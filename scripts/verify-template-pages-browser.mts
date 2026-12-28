/**
 * The three template pages in a real browser, from fixed answers, in both looks: the server's page is the old one to the
 * letter, a visit is counted once, buying asks the same in the same words, and every state fits every window.
 * Run: npm run verify:template-pages-browser   (TEMPLATE_SHOTS=<dir> says where the pictures go, TEMPLATE_ONLY=<words>
 * runs some of the checks)
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import puppeteer, { type Page } from "puppeteer";
import { bundleStudio, hydrationProblems, serverHtml, studioHtml } from "./studio-browser-harness.mts";
import { ITEMS } from "./verify-template-pages-fixtures";

const shots = process.env.TEMPLATE_SHOTS || path.join(tmpdir(), "template-page-shots");
mkdirSync(shots, { recursive: true });
const PATIENCE = 30_000;
const only = process.env.TEMPLATE_ONLY ? new RegExp(process.env.TEMPLATE_ONLY) : null;

// ── What the old look downloads ────────────────────────────────────────────

const source = (file: string) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const look = source("src/components/template-shop/look.tsx");
for (const [line] of look.matchAll(/^import .*$/gm)) {
  assert.ok(line.startsWith("import type ") || !/"\.\//.test(line), `the old look would load the new pages: ${line}`);
}
for (const file of ["src/app/(styles)/templates/page.tsx", "src/app/(styles)/templates/[slug]/page.tsx", "src/app/(dashboard)/my-templates/page.tsx", "src/components/templates/TeamTemplates.tsx"]) {
  const from = [...source(file).matchAll(/template-shop\/([\w-]+)"/g)].map(([, name]) => name);
  assert.deepEqual(from, ["look"], `${file} takes only the switch from the new pages`);
}
const css = source("src/components/template-shop/template-shop.css").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes[^\n]*/g, "");
for (const [, selector] of css.matchAll(/([^{}]+)\{/g)) {
  const one = selector.trim();
  if (one.startsWith("@")) continue;
  assert.match(one, /^(:is\()?\.(tp|cr-sh)\b/, `"${one}" reaches outside the template pages`);
}

// ── The pages ──────────────────────────────────────────────────────────────

const { appJs, appCss } = await bundleStudio(`
import { usePathname } from "next/navigation";
import { PublicStyleCommunityShell } from "./src/components/style-community/PublicStyleCommunityShell";
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
import { DetailLook, MineLook, ShopLook, TeamLook } from "./src/components/template-shop/look";
import TeamTemplates from "./src/components/templates/TeamTemplates";
import { MyTemplates } from "./src/components/templates/MyTemplates";
import { TemplateDetails } from "./src/components/templates/TemplateDetails";
import { TemplateGallery } from "./src/components/templates/TemplateGallery";
import ShopRoute from "./src/app/(styles)/templates/page";
import DetailRoute from "./src/app/(styles)/templates/[slug]/page";
import MineRoute from "./src/app/(dashboard)/my-templates/page";
import { ITEMS, MINE, OFFERS, TEAM } from "./scripts/verify-template-pages-fixtures";

// As the server pages put them together. That these do the same is checked below, on the server pages themselves.
function Body() {
  const at = usePathname();
  const query = new URLSearchParams(window.location.search);
  const items = query.has("none") ? [] : ITEMS;
  if (at === "/templates" && query.has("team")) return <TeamLook items={query.get("team") === "some" ? TEAM : []} classic={<p>the old page of the team</p>} />;
  if (at === "/templates") return <ShopLook items={items} initialFree={query.get("free") === "1"} classic={<TemplateGallery items={items} initialFree={query.get("free") === "1"} />} />;
  if (at === "/my-templates" && query.has("denied")) return <MineLook items={null} classic={<p role="alert">บัญชีนี้เข้าใช้ My Templates ไม่ได้</p>} />;
  if (at === "/my-templates") { const mine = query.has("none") ? [] : MINE; return <MineLook items={mine} classic={<MyTemplates items={mine} />} />; }
  const item = ITEMS.find(({ slug }) => at === "/templates/" + slug);
  if (item) return <DetailLook key={item.versionId} item={item} offer={OFFERS[item.slug]} classic={<TemplateDetails key={item.versionId} item={item} offer={OFFERS[item.slug]} />} />;
  return <p id="elsewhere">another page</p>;
}
function Frame() { return new URLSearchParams(location.search).has("guest")
  ? <PublicStyleCommunityShell poster><TemplateGallery items={ITEMS} /></PublicStyleCommunityShell>
  : <DashboardLayout><Body /></DashboardLayout>; }
const tree = <Frame />;

/** The real server pages, with and without an account, beside the old pages alone. */
window.__routes = async () => {
  const seen = [];
  const compare = async (name, route, old, look) => {
    const element = await route;
    seen.push([name, renderToString(element) === renderToString(old), element.type === look]);
  };
  const params = (slug) => ({ params: Promise.resolve({ slug }) });
  const search = (query) => ({ searchParams: Promise.resolve(query) });
  for (const user of [null, "somebody"]) {
    window.__user = user;
    const who = user ? "with an account" : "without an account";
    await compare("shop " + who, ShopRoute(search({})), <TemplateGallery items={ITEMS} initialFree={false} />, ShopLook);
    await compare("free shop " + who, ShopRoute(search({ free: "1" })), <TemplateGallery items={ITEMS} initialFree />, ShopLook);
    for (const slug of Object.keys(OFFERS)) {
      const item = ITEMS.find((one) => one.slug === slug);
      const offer = user ? OFFERS[slug] : null;
      await compare(slug + " " + who, DetailRoute(params(slug)), <TemplateDetails item={item} offer={offer} />, DetailLook);
    }
  }
  window.__mine = MINE;
  await compare("mine", MineRoute(), <MyTemplates items={MINE} />, MineLook);
  window.__mine = [];
  await compare("mine, nothing yet", MineRoute(), <MyTemplates items={[]} />, MineLook);
  window.__session = 403;
  await compare("mine, refused", MineRoute(), <p role="alert">บัญชีนี้เข้าใช้ My Templates ไม่ได้</p>, MineLook);
  window.__team = TEAM;
  const team = await TeamTemplates();
  const teamFiles = [...new DOMParser().parseFromString(renderToString(team), "text/html").querySelectorAll("main a")].map((node) => [node.getAttribute("href"), node.hasAttribute("download"), node.getAttribute("aria-label")]);
  window.__session = 401;
  const sent = await MineRoute().catch((error) => String(error));
  const missing = await DetailRoute(params("not-there")).catch((error) => String(error));
  return { seen, sent, missing, teamFiles, teamSwitches: team.type === TeamLook };
};`, {
  "@clerk/nextjs/server": "export const auth = async () => ({ userId: window.__user });",
  "@clerk/nextjs": `import { cloneElement } from "react"; export const useAuth = () => ({ userId: "clerk-1" }); export const getToken = async () => null; export const useClerk = () => ({ signOut() {} });
export const SignUpButton = ({children}) => children; export const SignInButton = ({ children, ...ways }) => cloneElement(children, { onClick: (event) => { children.props.onClick?.(event); (window.__signIns ??= []).push(ways); } });`,
  "next/navigation": `import {useSyncExternalStore} from "react"; const ls=new Set(); window.__go=(href)=>{history.pushState(null,"",href);ls.forEach(l=>l())}; export const usePathname=()=>useSyncExternalStore(l=>{ls.add(l);return()=>ls.delete(l)},()=>location.pathname,()=>location.pathname); const router={push:(h)=>window.__go(h),replace:(h)=>{history.replaceState(null,"",h);ls.forEach(l=>l())},prefetch(){}}; export const useRouter=()=>router; export const useSearchParams=()=>new URLSearchParams();
export const notFound = () => { throw new Error("not found") }; export const redirect = (to) => { throw new Error("redirect " + to) };`,
  "@/lib/ai-templates.server": `import { ITEMS, OFFERS } from "./scripts/verify-template-pages-fixtures";
export const getPublicTemplates = async (slug) => slug ? ITEMS.filter((item) => item.slug === slug) : ITEMS;
export const getTemplateOffer = async (slug) => window.__user ? OFFERS[slug] : null;
export const templateSession = async () => ({ status: window.__session ?? 200, viewer: {} });
export const getMyTemplates = async () => window.__mine;`,
  "@/lib/template-team.server": "export const teamTemplates = async () => window.__team;",
});

const PATHS = [
  "/templates?guest",
  "/templates", "/templates?free=1", "/templates?none=1", "/templates?team=some", "/templates?team=none",
  ...["shop-news", "one-topic", "price-list", "before-after", "paper-cut", "street-food", "long-topic", "night-city"].map((slug) => `/templates/${slug}`),
  "/my-templates", "/my-templates?none=1", "/my-templates?denied=1",
];
let ssr: Record<string, string> = {};

// ── The server ─────────────────────────────────────────────────────────────

type Answer = { status?: number; body: unknown } | "cut";
type World = {
  /** What the unlock address does, one after the other. */
  unlocks: (Answer | "hold")[];
  held: (() => void)[];
  noPreview?: boolean;
  /** The new look is allowed for this account. */
  available: boolean;
  log: { method: string; path: string; body: unknown }[];
  /** Pages asked for anew. */
  visits: string[];
  previews: string[];
};
const worlds = new Map<string, World>();
const CLIPS = ["news", "compare", "unboxing", "tips", "rainy-chat", "ayutthaya", "doodle", "chaophraya", "coffee-comic", "first-100k"];
const TYPES: Record<string, string> = { ".mp4": "video/mp4", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png" };

function sendFile(req: IncomingMessage, res: ServerResponse, file: string) {
  const type = TYPES[path.extname(file)];
  if (!type || !existsSync(file)) { res.writeHead(404); return void res.end(); }
  const whole = readFileSync(file);
  const from = /^bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1];
  if (from === undefined) { res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes" }); return void res.end(whole); }
  res.writeHead(206, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${from}-${whole.length - 1}/${whole.length}` });
  res.end(whole.subarray(Number(from)));
}

async function serve(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://x");
  const { pathname } = url;
  const send = (type: string, body: string, status = 200) => { res.writeHead(status, { "Content-Type": type }); res.end(body); };
  const json = (body: unknown, status = 200) => send("application/json", JSON.stringify(body), status);
  const world = worlds.get(/case=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
  if (pathname === "/app.css") return send("text/css", appCss);
  if (pathname === "/app.js") return send("text/javascript", appJs);
  res.setHeader("Connection", "close");
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  const preview = /^\/api\/templates\/([^/]+)\/preview$/.exec(pathname)?.[1];
  if (preview) {
    world?.previews.push(pathname + url.search);
    if (world?.noPreview) return json({ error: "not_found" }, 404);
    const place = ITEMS.findIndex((item) => item.slug === preview || item.versionId === preview);
    return sendFile(req, res, `public/create/${CLIPS[Math.max(0, place)]}/big.mp4`);
  }
  if (pathname.startsWith("/api/templates/")) {
    world?.log.push({ method: req.method ?? "GET", path: pathname + url.search, body: raw ? JSON.parse(raw) : null });
    let answer = world?.unlocks.shift() ?? { body: { ok: true, alreadyOwned: false, balanceAfter: 100 } };
    if (answer === "hold") {
      await new Promise<void>((resolve) => world!.held.push(resolve));
      answer = world!.unlocks.shift() ?? { body: { ok: true, alreadyOwned: false, balanceAfter: 100 } };
    }
    if (answer === "cut") return void res.destroy();
    return json((answer as { body: unknown }).body, (answer as { status?: number }).status);
  }
  if (pathname === "/api/user/me") return json({ id: "person-1", role: "USER", name: "Fixture", plan: "PRO", effectivePlan: "PRO", minuteQuota: true, minutesLimit: 80, minutesUsed: 3, newLookAvailable: world?.available ?? false });
  if (pathname === "/api/videos/jobs/active") return json({ making: [], ready: [], failed: [] });
  if (pathname === "/api/updates") return json({ currentVersion: "v1", unreadCount: 0, unreadStyleDropCount: 0, attentionUpdate: null });
  if (pathname === "/api/notifications") return json([]);
  if (pathname.startsWith("/api/")) return json({});
  if (TYPES[path.extname(pathname)]) return sendFile(req, res, path.join("public", pathname));
  world?.visits.push(pathname + url.search);
  return send("text/html;charset=utf-8", studioHtml(ssr[pathname + url.search] ?? ""));
}
const server = createServer((req, res) => { void serve(req, res).catch(() => res.destroy()); });
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address === "object");
const base = `http://127.0.0.1:${address.port}`;
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required"] });

// ── Opening a page ─────────────────────────────────────────────────────────

type Options = {
  width?: number;
  height?: number;
  look?: "new" | "old";
  /** False = the first visit of this browser: the account must say first that it has the new look. */
  remembered?: boolean;
  still?: boolean;
  unlocks?: World["unlocks"];
  noPreview?: boolean;
  /** The server refuses something on purpose: the browser writes that down as an error. */
  netErrors?: boolean;
};
let count = 0;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function open(at: string, { width = 1440, height = 900, look: which = "new", remembered = true, still, unlocks = [], noPreview, netErrors }: Options = {}) {
  const id = String(count += 1);
  const world: World = { unlocks, held: [], noPreview, available: which === "new", log: [], visits: [], previews: [] };
  worlds.set(id, world);
  const context = await browser.createBrowserContext();
  await context.setCookie({ name: "case", value: id, domain: "127.0.0.1", path: "/" });
  const page = await context.newPage();
  page.setDefaultTimeout(PATIENCE);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  page.on("console", (message) => {
    if (message.type() !== "error" && message.type() !== "warn") return;
    if (netErrors && message.text().startsWith("Failed to load resource")) return;
    problems.push(message.text());
  });
  await page.setViewport({ width, height });
  await (await page.createCDPSession()).send("Emulation.setFocusEmulationEnabled", { enabled: true });
  if (still) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  if (remembered && which === "new") await page.evaluateOnNewDocument(() => localStorage.setItem("studio-look-available", "1"));
  await page.goto(base + at, { waitUntil: "load" });
  await page.waitForSelector(which === "new" ? ".tp-view" : "main video, main p, main h1");
  await page.evaluate(() => document.fonts.ready);
  const close = async () => {
    assert.deepEqual(problems, [], "errors in the browser");
    assert.deepEqual(await hydrationProblems(page), [], "React had to repair the server HTML");
    worlds.delete(id);
    await context.close();
  };
  return { page, world, close };
}

async function becomes<T>(read: () => T | Promise<T>, wanted: T, name?: string) {
  const end = Date.now() + PATIENCE / 2;
  let now = await read();
  while (!isDeepStrictEqual(now, wanted) && Date.now() < end) {
    await wait(40);
    now = await read();
  }
  assert.deepEqual(now, wanted, name);
}
type Event = [string, Record<string, unknown> | undefined];
/** What was counted about templates. The step of a press is a field of its own beside the properties. */
const events = (page: Page) => page.evaluate(() => ((window as unknown as { __events?: Event[] }).__events ?? []).filter(([name]) => name.startsWith("template_")) as Event[]);
const go = (page: Page, href: string) => page.evaluate((to) => (window as unknown as { __go: (href: string) => void }).__go(to), href);
/** A press on the first thing with these words, as a finger does it. */
async function press(page: Page, words: string, within = "main") {
  const found = await page.waitForFunction((text, root) => [...document.querySelectorAll<HTMLElement>(`${root} button, ${root} a, ${root} summary`)]
    .find((node) => node.checkVisibility() && (node.getAttribute("aria-label") ?? node.textContent ?? "").replace(/\s+/g, " ").trim().startsWith(text)), {}, words, within);
  const node = found.asElement() as import("puppeteer").ElementHandle<HTMLElement>;
  // Clear of the menu at the bottom edge of a phone.
  await node.evaluate((it) => it.scrollIntoView({ block: "center" }));
  await node.click();
}
const text = (page: Page, selector: string) => page.$eval(selector, (node) => (node.textContent ?? "").replace(/\s+/g, " ").trim()).catch(() => null);
const focused = (page: Page) => page.evaluate(() => (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "").trim());
const land = (page: Page) => page.evaluate(async () => {
  await document.fonts.ready;
  for (const animation of document.getAnimations()) if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

/** What must hold in every state and every window. `root` is the page, or the sheet over it. */
async function fits(page: Page, name: string, root = ".tp-view") {
  await land(page);
  await becomes(() => page.evaluate((selector) => {
    const wrong: string[] = [];
    const view = document.querySelector<HTMLElement>(selector)!;
    // Rows that scroll by themselves on a phone: the kinds and the paper tabs.
    const rows = innerWidth <= 760 ? ".tp-fil, .pt" : ".tp-fil";
    const inside = selector === ".tp-view" ? view : view.querySelector<HTMLElement>(".cr-sh-body")!;
    if (document.documentElement.scrollWidth > innerWidth) wrong.push("the window scrolls sideways");
    if (inside.scrollWidth > inside.clientWidth) wrong.push(`wider than the window by ${inside.scrollWidth - inside.clientWidth}`);
    const shown = (node: Element) => node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !node.closest(".sr-only");
    const goes = [...view.querySelectorAll(".pk-go")].filter(shown).length;
    if (goes > 1) wrong.push(`${goes} main buttons`);
    for (const node of view.querySelectorAll<HTMLElement>("button, a, summary")) {
      const { width, height, left, right } = node.getBoundingClientRect();
      if (shown(node) && !node.closest(rows) && (left < -1 || right > innerWidth + 1)) wrong.push(`"${node.textContent}" leaves the window by ${Math.round(Math.max(-left, right - innerWidth))}`);
      if (shown(node) && (Math.round(width) < 44 || Math.round(height) < 44)) wrong.push(`"${node.textContent}" is ${Math.round(width)} x ${Math.round(height)}`);
    }
    for (const slab of [...view.querySelectorAll<HTMLElement>(".pk-go, .pk-b2")].filter(shown)) {
      const words = document.createRange();
      words.selectNodeContents(slab.querySelector(":scope > span") ?? slab);
      const over = words.getBoundingClientRect().width - slab.clientWidth;
      if (over > -8) wrong.push(`the words of "${slab.textContent}" reach the edge of their button (${Math.round(over)})`);
    }
    const light = (colour: string) => {
      const [r, g, b] = colour.match(/[\d.]+/g)!.map(Number).map((part) => part / 255).map((part) => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4);
      return .2126 * r + .7152 * g + .0722 * b;
    };
    const contrast = (one: number, other: number) => (Math.max(one, other) + .05) / (Math.min(one, other) + .05);
    const probe = document.body.appendChild(document.createElement("i"));
    const lightOf = (value: string) => { probe.style.color = value; return light(getComputedStyle(probe).color); };
    // The papers a word can lie on; light words lie on ink.
    const papers = [getComputedStyle(view.closest(".pk") ?? view).getPropertyValue("--pk-paper-shade") || "#f6e6d2", "#fff"].map(lightOf);
    const ink = lightOf("#0b0b0b");
    const words = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
    for (let word = words.nextNode(); word; word = words.nextNode()) {
      const parent = word.parentElement!;
      const content = word.textContent!.trim();
      if (!content || !shown(parent) || parent.closest(".pk-tt, details:not([open]) > :not(summary)")) continue;
      const { fontSize, color } = getComputedStyle(parent);
      if (parseFloat(fontSize) < 16) wrong.push(`"${content}" is ${fontSize}`);
      const own = light(color);
      const least = own > .5 ? contrast(own, ink) : parent.closest(".pk-go") ? contrast(own, lightOf("#00d5c8")) : Math.min(...papers.map((paper) => contrast(own, paper)));
      if (least < 4.5) wrong.push(`"${content}" has a contrast of ${least.toFixed(1)}`);
      const range = document.createRange();
      range.selectNodeContents(word);
      const box = range.getBoundingClientRect();
      // A row that scrolls by itself, such as the kinds on a phone, may go on past the edge.
      if (!parent.closest(rows) && (box.right > innerWidth + 1 || box.left < -1)) wrong.push(`"${content}" leaves the window`);
    }
    probe.remove();
    return [...new Set(wrong)];
  }, root), [], name);
}

async function picture(page: Page, name: string) {
  const { width, height } = page.viewport()!;
  // Prints in sight have their picture.
  await page.waitForFunction(() => [...document.querySelectorAll(".tp-print[data-print=waiting]")].every((node) => {
    const box = node.getBoundingClientRect();
    return box.top >= innerHeight || box.bottom <= 0;
  }));
  await land(page);
  await page.screenshot({ path: path.join(shots, `${name}-${width}.png`) as `${string}.png` });
  assert.ok(height);
}

const SIZES = [[1440, 900], [1366, 600], [1024, 768], [800, 900], [390, 844], [360, 640]] as const;
const checks: [string, () => Promise<void>][] = [];
const check = (name: string, run: () => Promise<void>) => { checks.push([name, run]); };

// ── The old look, to the letter ────────────────────────────────────────────

check("the server pages give the old page, and nothing but it to somebody without an account", async () => {
  const page = await browser.newPage();
  await page.goto(`${base}/blank`);
  const { seen, sent, missing, teamFiles, teamSwitches } = await page.evaluate(() => (window as unknown as { __routes: () => Promise<{ seen: [string, boolean, boolean][]; sent: string; missing: string; teamFiles: unknown[]; teamSwitches: boolean }> }).__routes());
  assert.equal(seen.length, 23);
  for (const [name, same, switches] of seen) {
    assert.ok(same, `${name}: the HTML is that of the old page`);
    assert.equal(switches, !name.endsWith("without an account"), `${name}: the switch is there only for an account`);
  }
  assert.equal(sent, "Error: redirect /login?redirect_url=%2Fmy-templates");
  assert.equal(missing, "Error: not found");
  assert.ok(teamSwitches);
  const team = await open("/templates?team=some");
  assert.deepEqual(await team.page.$$eval(".tp a:not(.pt a)", (all) => all.map((node) => [node.getAttribute("href"), node.hasAttribute("download"), node.getAttribute("aria-label")])), teamFiles, "the team gets the same files");
  assert.equal(teamFiles.length, 5);
  await team.close();
  await page.close();
});

const LIST_VIEW: Event = ["template_list_view", { count: 10, freeFilter: false }];
check("guest catalog: the list is counted once and no account tab is offered", async () => {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const { page, close } = await open("/templates?guest", { width, height });
    await fits(page, "guest");
    assert.deepEqual(await events(page), [LIST_VIEW]);
    assert.equal(await page.$("a[href='/brands'], a[href='/my-templates']"), null);
    assert.ok(await page.$(".tp-feature a[href^='/login']"));
    await picture(page, "guest");
    await close();
  }
});
const detailView = (slug: string, signedIn = true): Event => ["template_detail_view", { slug, price: ITEMS.find((item) => item.slug === slug)!.price, signedIn }];

for (const which of ["old", "new"] as const) check(`a visit is counted once, ${which} look`, async () => {
  const { page, close } = await open("/templates", { look: which });
  await becomes(() => events(page), [LIST_VIEW]);
  await go(page, "/templates/price-list");
  await becomes(() => events(page), [LIST_VIEW, detailView("price-list")]);
  await go(page, "/templates");
  await becomes(() => events(page), [LIST_VIEW, detailView("price-list"), LIST_VIEW]);
  await wait(300);
  assert.deepEqual(await events(page), [LIST_VIEW, detailView("price-list"), LIST_VIEW]);
  assert.equal(await page.$(".tp") !== null, which === "new");
  await close();
  const detail = await open("/templates/street-food", { look: which });
  await becomes(() => events(detail.page), [detailView("street-food", false)]);
  await wait(300);
  assert.equal((await events(detail.page)).length, 1);
  await detail.close();
});

check("the first visit of a browser is counted once too, and filters are not visits", async () => {
  const { page, close } = await open("/templates?free=1", { remembered: false });
  await press(page, "เฉพาะชุดฟรี");
  await press(page, "ขายของ");
  await wait(300);
  assert.deepEqual(await events(page), [["template_list_view", { count: 10, freeFilter: true }]]);
  await close();
});

// ── Getting a template: both looks ask and count the same ──────────────────

const WORDS = {
  old: { take: "รับฟรี", buy: "ปลดล็อกด้วยเครดิต", yesFree: "ยืนยันรับฟรี", yes: "ยืนยันใช้ 20 เครดิต", dialog: "main dialog[open]" },
  new: { take: "รับฟรี", buy: "ปลดล็อกด้วยเครดิต", yesFree: "ยืนยันรับฟรี", yes: "ยืนยันใช้ 20 เครดิต", dialog: "dialog.cr-sh[open]" },
};
const told: Record<string, unknown> = {};
for (const which of ["old", "new"] as const) check(`getting one, ${which} look`, async () => {
  const words = WORDS[which];
  const seen: unknown[] = [];
  const cases: [slug: string, answer: Answer, then: string][] = [
    ["shop-news", { body: { ok: true, alreadyOwned: false } }, "คุณมีเทมเพลตนี้แล้ว"],
    ["price-list", { body: { ok: true, alreadyOwned: false, balanceAfter: 100 } }, "คงเหลือ 100 เครดิต"],
    ["price-list", { status: 402, body: { ok: false, error: "insufficient", balance: 7, shortfall: 13 } }, "ขาดอีก 13 เครดิต"],
    ["price-list", { status: 401, body: { ok: false, error: "unauthorized" } }, "กรุณาเข้าสู่ระบบอีกครั้งด้วยบัญชีที่ใช้งานได้"],
    ["price-list", { status: 403, body: { ok: false, error: "forbidden" } }, "กรุณาเข้าสู่ระบบอีกครั้งด้วยบัญชีที่ใช้งานได้"],
    ["price-list", { status: 409, body: { ok: false, error: "offer_changed" } }, "ราคาหรือรุ่นเปลี่ยนแล้ว กรุณาตรวจรายละเอียดใหม่"],
    ["price-list", { status: 404, body: { ok: false, error: "not_available" } }, "เทมเพลตนี้ปิดรับการปลดล็อกแล้ว"],
    ["price-list", { status: 503, body: { ok: false, error: "unavailable" } }, "ยังยืนยันผลไม่ได้"],
    ["price-list", "cut", "ยังยืนยันผลไม่ได้"],
  ];
  await Promise.all([0, 1, 2].map(async (lane) => {
    for (const [index, [slug, answer, then]] of cases.entries()) {
      if (index % 3 !== lane) continue;
      const { page, world, close } = await open(`/templates/${slug}`, { look: which, unlocks: [answer], netErrors: true });
      await press(page, slug === "shop-news" ? words.take : words.buy);
      await page.waitForSelector(words.dialog);
      assert.equal(world.log.length, 0, "nothing is asked before the person says yes");
      await press(page, slug === "shop-news" ? words.yesFree : words.yes, "dialog[open]");
      await page.waitForFunction((wanted) => document.querySelector("main")!.textContent!.includes(wanted) && !document.querySelector("dialog[open]"), {}, then);
      if (which === "new") {
        const main = answer === "cut" || (answer.status && answer.status !== 402) ? "โหลดข้อมูลใหม่" : answer.status === 402 ? "เติมเครดิต" : "ไปโหลดไฟล์";
        await becomes(() => focused(page), main, "the focus goes on at what comes next");
        await fits(page, then);
      }
      seen[index] = { log: world.log, events: (await events(page)).slice(1) };
      await close();
    }
  }));
  told[which] = seen;
});

check("one request however often it is pressed, and the question stays until the answer", async () => {
  const { page, world, close } = await open("/templates/price-list", { unlocks: ["hold"] });
  await press(page, "ปลดล็อกด้วยเครดิต");
  assert.equal(await focused(page), "ยกเลิก", "the careful answer has the focus");
  await fits(page, "the question", "dialog.cr-sh");
  await page.evaluate(() => { const yes = document.querySelector<HTMLElement>("dialog[open] .pk-go")!; yes.click(); yes.click(); });
  await becomes(() => text(page, "dialog[open] .pk-go"), "กำลังตรวจสอบ");
  await page.keyboard.press("Escape");
  await press(page, "ยกเลิก", "dialog[open]");
  await press(page, "ปิด", "dialog[open]");
  await page.mouse.click(5, 450);
  await page.evaluate(() => document.querySelector<HTMLElement>("dialog[open] .pk-go")!.click());
  await wait(200);
  assert.ok(await page.$("dialog.cr-sh[open]"));
  assert.equal(world.log.length, 1);
  // The browser closes a dialog at the second Escape whatever a page says: the answer still arrives.
  await page.keyboard.press("Escape");
  world.held.splice(0).forEach((letGo) => letGo());
  await page.waitForFunction(() => document.querySelector(".tp-buy")!.textContent!.includes("คงเหลือ 100 เครดิต"));
  await becomes(() => focused(page), "ไปโหลดไฟล์");
  assert.equal(world.log.length, 1);
  await close();
});

check("the question by keyboard, and the focus goes back", async () => {
  const { page, world, close } = await open("/templates/shop-news");
  await page.focus(".tp-buy .pk-go");
  await page.keyboard.press("Enter");
  await page.waitForSelector("dialog.cr-sh[open]");
  for (let step = 0; step < 5; step += 1) {
    await page.keyboard.press("Tab");
    assert.ok(await page.evaluate(() => document.querySelector("dialog[open]")!.contains(document.activeElement)), "Tab stays inside");
  }
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("dialog"));
  assert.equal(await focused(page), "รับฟรี");
  assert.equal(world.log.length, 0);
  await close();
});

check("no account, too few credits, closed: the same ways out and the same counts", async () => {
  const seen: Record<string, unknown> = {};
  for (const which of ["old", "new"] as const) {
    const out = await open("/templates/street-food", { look: which });
    await press(out.page, "เข้าสู่ระบบเพื่อปลดล็อก");
    const ways = await out.page.evaluate(() => (window as unknown as { __signIns: unknown }).__signIns);
    const outEvents = await events(out.page);
    await out.close();
    const short = await open("/templates/before-after", { look: which });
    const top = await short.page.$$eval("main a", (all) => all.find((node) => node.textContent!.includes("เติมเครดิต"))!.getAttribute("href"));
    await short.page.evaluate(() => addEventListener("click", (event) => event.preventDefault()));
    await press(short.page, "เติมเครดิต");
    const shortEvents = await events(short.page);
    await short.close();
    const shut = await open("/templates/paper-cut", { look: which });
    assert.ok((await text(shut.page, "main"))!.includes("กรุณากลับมาใหม่ภายหลัง"));
    assert.ok(!(await text(shut.page, "main"))!.includes("ปลดล็อกด้วยเครดิต "));
    assert.equal(await shut.page.$(".tp-buy button"), null);
    await shut.close();
    seen[which] = { ways, outEvents, top, shortEvents };
  }
  assert.deepEqual(seen.new, seen.old);
  assert.deepEqual((seen.new as { top: string }).top, "/settings?tab=billing&returnTo=%2Ftemplates%2Fbefore-after#credits");
  assert.equal((seen.new as { outEvents: Event[] }).outEvents.length, 2);
  assert.equal((seen.new as { shortEvents: Event[] }).shortEvents.length, 2);
});

// ── The shop ───────────────────────────────────────────────────────────────

const titles = (page: Page) => page.$$eval(".tp-wall h3", (all) => all.map((node) => node.textContent));
const named = (test: (item: (typeof ITEMS)[number]) => boolean) => ITEMS.filter(test).map((item) => item.title);

check("choosing in the shop", async () => {
  const { page, close } = await open("/templates");
  assert.deepEqual(await titles(page), ITEMS.map((item) => item.title), "the free ones first, none twice");
  assert.equal(await page.$$eval(".tp-lead", (all) => all.length), 2);
  assert.deepEqual(await page.$$eval(".tp-fil button", (all) => all.map((node) => node.textContent)), ["เฉพาะชุดฟรี2", "ทุกหมวด10", "ข่าว1", "เล่าเรื่อง3", "ขายของ3", "อาหาร1", "ท่องเที่ยว2"]);
  await press(page, "ขายของ");
  await becomes(() => titles(page), named((item) => item.category === "ขายของ"));
  assert.equal(await text(page, ".tp-side [role=status]"), "3 ชุด");
  await press(page, "เฉพาะชุดฟรี");
  await becomes(() => titles(page), []);
  assert.equal(await text(page, ".tp-none h2"), "ไม่มีชุดที่ตรงกับที่เลือก");
  await fits(page, "nothing matches");
  await picture(page, "shop-no-match");
  await press(page, "ดูทั้งหมด");
  await becomes(() => titles(page), ITEMS.map((item) => item.title));
  await press(page, "เฉพาะชุดฟรี");
  await becomes(() => titles(page), named((item) => item.price === 0));
  assert.equal(await page.$eval(".tp-fil button", (node) => node.getAttribute("aria-pressed")), "true");
  await close();
  const free = await open("/templates?free=1");
  assert.deepEqual(await titles(free.page), named((item) => item.price === 0));
  await free.close();
});

check("every way out of the pages of the old look is in the new one", async () => {
  for (const at of ["/templates", "/templates?none=1", "/templates/one-topic", "/templates/price-list", "/templates/before-after", "/my-templates", "/my-templates?none=1"]) {
    const links: Record<string, string[]> = {};
    for (const which of ["old", "new"] as const) {
      const { page, close } = await open(at, { look: which });
      links[which] = await page.$$eval(which === "old" ? "main a" : ".tp a", (all) => [...new Set(all.map((node) => node.getAttribute("href")!))].filter((href) => !href.startsWith("#")).sort());
      await close();
    }
    const strip = ["/styles", "/templates", "/my-templates", "/brands"]; // the old frame's own strip, now the paper tabs
    assert.deepEqual(links.old.filter((href) => !links.new.includes(href) && !strip.includes(href)), [], `${at} lost a way out`);
  }
});

check("a sample plays only when pressed, stops out of sight, and can be loaded again", async () => {
  const { page, world, close } = await open("/templates");
  const first = ".tp-lead .tp-print";
  await page.waitForSelector(`${first}[data-print=still]`);
  assert.ok(new Set(world.previews).size < ITEMS.length, "samples far below are not loaded yet");
  assert.ok(world.previews.includes("/api/templates/shop-news/preview?versionId=shop-news-v2"));
  assert.ok(await page.$$eval("video", (all) => all.every((video) => video.paused)), "nothing plays by itself");
  await page.focus(`${first} button`);
  await page.keyboard.press("Enter");
  await page.waitForFunction((selector) => { const video = document.querySelector<HTMLVideoElement>(`${selector} video`)!; return !video.paused && video.muted && video.controls; }, {}, first);
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), "VIDEO", "the focus goes on at the clip");
  await page.$eval(".tp-view", (view) => view.scrollTo(0, view.scrollHeight));
  await page.waitForFunction((selector) => document.querySelector<HTMLVideoElement>(`${selector} video`)!.paused, {}, first);
  await close();
  const lost = await open("/templates", { noPreview: true, netErrors: true });
  await lost.page.waitForSelector(`${first}[data-print=failed]`);
  await fits(lost.page, "no samples");
  await picture(lost.page, "shop-no-samples");
  lost.world.noPreview = false;
  await press(lost.page, "โหลดตัวอย่าง ข่าวเด่นร้านเล็ก อีกครั้ง");
  await lost.page.waitForSelector(`${first}[data-print=still]`);
  await lost.close();
});

check("the clip that teaches, in the page and over it", async () => {
  const { page, close } = await open("/templates");
  const playing = (at: number) => page.waitForFunction((from) => { const video = document.querySelector<HTMLVideoElement>(".tp-lesson video")!; return !video.paused && video.currentTime >= from && video.currentTime < from + 20; }, {}, at);
  const help = ".tp-help details";
  assert.equal(await page.$eval(help, (d) => d.hasAttribute("open")), false);
  assert.ok(await page.$eval(".tp-help > p", (p) => p.innerText.includes("Claude Desktop") && p.innerText.includes("Codex Desktop")));
  await page.focus(help + " summary");
  await page.keyboard.press("Enter");
  await page.waitForSelector(help + "[open] .tp-word", { visible: true });
  await fits(page, "template help expanded");
  await press(page, "ดูคลิปสอนใช้ 3 นาที");
  await playing(0);
  await page.waitForFunction(() => { const box = document.querySelector(".tp-teach")!.getBoundingClientRect(); return box.top >= 0 && box.top < innerHeight * .7; });
  await press(page, "1:18");
  await playing(78);
  await becomes(() => page.$$eval(".tp-chapters button", (all) => all.map((node) => node.getAttribute("aria-pressed"))), ["false", "false", "true", "false"]);
  await close();
  const mine = await open("/my-templates");
  await press(mine.page, "ดูคลิปสอนใช้ 3 นาที");
  await mine.page.waitForFunction(() => { const video = document.querySelector<HTMLVideoElement>("dialog[open] video")!; return !video.paused && video.currentTime >= 78; });
  await fits(mine.page, "the lesson", "dialog.cr-sh");
  await picture(mine.page, "lesson");
  await mine.page.keyboard.press("Escape");
  await mine.page.waitForFunction(() => !document.querySelector("dialog"));
  assert.equal(await focused(mine.page), "ดูคลิปสอนใช้ 3 นาที");
  await mine.page.setViewport({ width: 390, height: 844 });
  await press(mine.page, "ดูคลิปสอนใช้ 3 นาที");
  await mine.page.waitForSelector("dialog[open] video");
  await fits(mine.page, "the lesson on a phone", "dialog.cr-sh");
  await picture(mine.page, "lesson");
  await mine.close();
});

// ── What the person has ────────────────────────────────────────────────────

check("the files of the person: the same addresses, the current one first", async () => {
  const files: Record<string, unknown> = {};
  for (const which of ["old", "new"] as const) {
    const { page, close } = await open("/my-templates", { look: which });
    files[which] = await page.$$eval("main a[href*='/download']", (all) => all.map((node) => [node.getAttribute("href"), node.getAttribute("aria-label")]));
    await close();
  }
  assert.deepEqual(files.new, files.old);
  assert.equal((files.new as unknown[]).length, 5);
  const { page, close } = await open("/my-templates");
  const third = await text(page, ".tp-own:nth-child(3)");
  assert.ok(third!.includes("รุ่น 1.2.0 รุ่นปัจจุบัน ·") && third!.includes("รุ่นที่ปลดล็อก") && third!.includes("กลับไปใช้รุ่นที่ทดสอบครบ"));
  assert.ok((await text(page, ".tp-own:nth-child(4)"))!.includes("ยังไม่มีรุ่นที่พร้อมให้ดาวน์โหลด"));
  assert.deepEqual(await page.$$eval("time", (all) => all.map((node) => node.textContent)), await (async () => {
    const old = await open("/my-templates", { look: "old" });
    const dates = await old.page.$$eval("main time", (all) => all.map((node) => node.textContent));
    await old.close();
    return dates;
  })());
  await close();
});

check("a person who wants less movement gets none", async () => {
  const { page, close } = await open("/templates", { still: true });
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".tp *")].filter((node) => {
    const { animationName, transitionDuration } = getComputedStyle(node);
    return animationName !== "none" || parseFloat(transitionDuration) > 0;
  }).length), 0);
  await close();
});

// ── Every state in every window ────────────────────────────────────────────

const STATES: [name: string, at: string][] = [
  ["shop", "/templates"], ["shop-free", "/templates?free=1"], ["shop-empty", "/templates?none=1"], ["team", "/templates?team=some"], ["team-empty", "/templates?team=none"],
  ["detail-free", "/templates/shop-news"], ["detail-owned", "/templates/one-topic"], ["detail-paid", "/templates/price-list"], ["detail-short", "/templates/before-after"],
  ["detail-closed", "/templates/paper-cut"], ["detail-signin", "/templates/street-food"], ["detail-topic", "/templates/long-topic"],
  ["mine", "/my-templates"], ["mine-empty", "/my-templates?none=1"], ["mine-denied", "/my-templates?denied=1"],
];
for (const [name, at] of STATES) check(`${name} fits every window`, async () => {
  const { page, close } = await open(at);
  for (const [width, height] of SIZES) {
    await page.setViewport({ width, height });
    await page.evaluate(() => { document.querySelector(".tp-view")!.scrollTop = 0; });
    await fits(page, `${name} at ${width} x ${height}`);
    if (width === 1440 || width === 390) await picture(page, name);
    if (["shop", "detail-paid", "mine"].includes(name) && (width === 1366 || width === 800)) await picture(page, name);
    if (width === 1440 || width === 390) {
      if (name === "shop" || name === "detail-paid" || name === "mine") {
        for (const [part, where] of [["middle", .5], ["end", 1]] as const) {
          await page.evaluate((share) => { const view = document.querySelector(".tp-view")!; view.scrollTop = (view.scrollHeight - view.clientHeight) * share; }, where);
          await picture(page, `${name}-${part}`);
        }
      }
    }
  }
  assert.equal(await page.$$eval("h1", (all) => all.length), 1, "one headline");
  await close();
});

check("the question fits every window", async () => {
  // The highest price has the longest words.
  const { page, close } = await open("/templates/night-city");
  for (const [width, height] of SIZES) {
    await page.setViewport({ width, height });
    await press(page, "ปลดล็อกด้วยเครดิต");
    await page.waitForSelector("dialog.cr-sh[open]");
    await fits(page, `the question at ${width}`, "dialog.cr-sh");
    if (width === 1440 || width === 390) await picture(page, "question");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("dialog"));
  }
  await close();
});

// ── Run ────────────────────────────────────────────────────────────────────

const failures: string[] = [];
let passed = 0;
try {
  const blank = await browser.newPage();
  await blank.goto(`${base}/blank`, { waitUntil: "load" });
  ssr = await serverHtml(blank, PATHS);
  await blank.close();
  const queue = checks.filter(([name]) => !only || only.test(name));
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [name, run] = next;
      try {
        await run();
        passed += 1;
        console.log(`  ok  ${name}`);
      } catch (error) {
        failures.push(name);
        console.error(`FAIL  ${name}\n${error instanceof Error ? error.stack : String(error)}\n`);
      }
    }
  }));
  if (told.old && told.new) {
    try {
      assert.deepEqual(told.new, told.old);
      passed += 1;
      console.log("  ok  both looks sent and counted the same while getting one");
    } catch (error) {
      failures.push("both looks the same");
      console.error(`FAIL  both looks sent and counted the same\n${String(error)}\n`);
    }
  }
} finally {
  await Promise.race([browser.close(), wait(3_000)]);
  server.close();
}
console.log(`\n${failures.length ? "FAILED" : "PASS"}: ${passed} checks, ${failures.length} failed. Pictures: ${shots}`);
process.exit(failures.length ? 1 : 0);
