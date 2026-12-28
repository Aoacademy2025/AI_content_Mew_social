/**
 * The pages of the styles in a real browser, from fixed answers: the wall with the person's brand beside it, one style,
 * and the clips made with HERO AI. Every state and window, every request beside the one the old look sends, the keyboard,
 * and nothing sent twice while the look is not known yet.
 * Run: npm run verify:styles-page-browser   (STYLES_SHOTS=<dir> keeps pictures of the states, STYLES_ONLY=<words> runs some)
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import puppeteer, { type Page } from "puppeteer";
import { createBrandSetupSeed } from "../src/lib/brand-setup";
import { evaluateStyleCommunityItemAccess } from "../src/lib/style-community-access";
import { ALL_SEEDED_STYLE_ITEMS } from "../src/lib/style-community-batch1-data";
import { toPublicStyleCommunityDetail, toPublicStyleCommunitySummary, type RawStyleCommunityRow } from "../src/lib/style-community-contract";
import { bundleStudio, hydrationProblems, studioHtml } from "./studio-browser-harness.mts";

const PATIENCE = 20_000;
const shots = process.env.STYLES_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const only = process.env.STYLES_ONLY ? new RegExp(process.env.STYLES_ONLY) : null;

const toaster = /<Toaster\s[\s\S]*?\n {10}\/>/.exec(readFileSync("src/app/layout.tsx", "utf8").replaceAll("\r\n", "\n"))?.[0];
assert.ok(toaster, "the toast host is in the root layout");
const { appJs, appCss } = await bundleStudio(`
import { Toaster } from "sonner";
import { usePathname } from "next/navigation";
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
import { PublicStyleCommunityShell } from "./src/components/style-community/PublicStyleCommunityShell";
import { StyleCommunityHubClient } from "./src/components/style-community/StyleCommunityHubClient";
import { ShowcaseSwitch, StylesSwitch, StyleSwitch } from "./src/components/style-community/styles-switch";
const PAGES = { wall: StylesSwitch, one: StyleSwitch, show: ShowcaseSwitch };
function Body() {
  const path = usePathname();
  const Page = PAGES[window.__page];
  return path === window.__path ? <Page {...window.__props} /> : <p id="elsewhere">another page</p>;
}
function Frame() { return <>{window.__props?.viewer?.authenticated === false
  ? <PublicStyleCommunityShell poster><StyleCommunityHubClient {...window.__props} /></PublicStyleCommunityShell>
  : <DashboardLayout><Body /></DashboardLayout>}${toaster}</>; }
const tree = <Frame />;`);

// ── The fixed answers: the real catalogue of the repository ─────────────────

type Json = Record<string, unknown>;
const rows = ALL_SEEDED_STYLE_ITEMS.map((item, at) => ({
  ...item, id: `item-${at}`, techniquesJson: JSON.stringify(item.techniques), contentCategoriesJson: JSON.stringify(item.contentCategories),
  fitTagsJson: JSON.stringify(item.fitTags), recipeJson: JSON.stringify(item.recipe), anatomyJson: JSON.stringify(item.anatomy),
  starterScriptBlueprintJson: item.starterScriptBlueprint ? JSON.stringify(item.starterScriptBlueprint) : null,
  constituentSlugsJson: JSON.stringify(item.constituentSlugs), usageCount: at * 3, internalRefUrl: null, internalRefNotes: null,
  authorUserId: null, publishedByUserId: null, publishedAt: null, batch: { slug: "b", title: "ชุดแรก" },
}) as unknown as RawStyleCommunityRow);
type Plan = "FREE" | "PRO";
const decide = (row: RawStyleCommunityRow, plan: Plan) => evaluateStyleCommunityItemAccess({
  item: { status: row.status, accessTier: row.accessTier === "FREE" ? "FREE" : "PRO", hasExternalProviderCost: row.hasExternalProviderCost },
  viewer: { userId: "person-1", effectivePlan: plan, suspended: false, isInternalTeam: false, canUsePaidFeatures: plan === "PRO", activeConversionTrial: false },
});
const summary = (row: RawStyleCommunityRow, plan: Plan) => toPublicStyleCommunitySummary(row, { bookmarked: false, access: decide(row, plan) });
const viewer = (plan: Plan) => ({ authenticated: true, effectivePlan: plan, isPaidEquivalent: plan === "PRO", isActiveConversionTrial: false, isInternalTeam: false });
const clips = rows.filter((row) => row.kind === "clip_style");
const popular = clips.slice(0, 4).map((row) => row.slug);
const proClip = clips.find((row) => row.accessTier === "PRO")!;
const withParts = clips.find((row) => JSON.parse(row.constituentSlugsJson).length > 0)!;
const insert = rows.find((row) => row.subKind === "motion_broll")!;
const WISHES = [
  { id: "w1", title: "เล่าตำนานวัดเก่า", description: "โทนทอง เปลี่ยนภาพช้า ๆ", desiredKind: "clip_style", status: "pending", voteCount: 12, votedByMe: false, authorDisplayName: "ผู้ใช้หนึ่ง", fulfilledStyle: null, fulfilledAt: null, createdAt: "2026-12-01T00:00:00.000Z" },
  { id: "w2", title: "ข่าวเช้าแบบสั้น", description: null, desiredKind: "clip_style", status: "published", voteCount: 30, votedByMe: true, authorDisplayName: "ผู้ใช้สอง", fulfilledStyle: { slug: clips[1].slug, thaiTitle: clips[1].thaiTitle, accessTier: "PRO" }, fulfilledAt: null, createdAt: "2026-12-01T00:00:00.000Z" },
];
const wall = (plan: Plan = "PRO", more: Json = {}) => ({ page: "wall", path: "/styles", props: { initialItems: rows.map((row) => summary(row, plan)), popularSlugs: popular, initialRequests: WISHES, viewer: viewer(plan), initialFilters: { modeTab: "clip_style", ...more } } });
const one = (row: RawStyleCommunityRow, plan: Plan = "PRO", more: Json = {}) => ({
  page: "one", path: `/styles/${row.slug}`,
  props: {
    item: toPublicStyleCommunityDetail(row, { bookmarked: false, access: decide(row, plan) }), viewer: viewer(plan), autoApply: false,
    constituents: (JSON.parse(row.constituentSlugsJson) as string[]).map((slug) => summary(rows.find((part) => part.slug === slug)!, plan)), ...more,
  },
});
const show = (plan: Plan = "PRO") => ({ page: "show", path: "/styles/showcase", props: { items: rows.map((row) => summary(row, plan)), viewer: viewer(plan) } });

const DEFAULTS = {
  script: { styleId: null, tone: "", analysisNotes: null, sampleText: null }, voice: { provider: "gemini", voiceId: "Aoede" },
  subtitle: { presetId: null, config: {} }, brandMark: { assetId: null, enabled: false, position: "top-right", sizePct: 12, opacity: 1 },
} as Parameters<typeof createBrandSetupSeed>[0];
function brand(id: string, name: string, more: Json = {}) {
  const payload = { ...createBrandSetupSeed(DEFAULTS, []), name };
  return { id, name, niche: "ขนมไทย", audience: "", tone: "", bannedWords: [], ctaStyle: "follow", language: "th", analysisNotes: null, sampleText: null, activeRevisionNumber: 1, frozen: false, legacyVisualFormat: false, updatedAt: "2026-12-01T00:00:00.000Z", draft: null, revisions: [{ id: `${id}-r1`, version: 1, payload, createdAt: "2026-12-01T00:00:00.000Z" }], ...more };
}
const library = (profiles: unknown[], more: Json = {}) => ({ cohort: "all", profiles, cap: 5, canCreate: true, imageAccess: { canUse: true, reason: "eligible", upgradeUrl: "/pricing" }, availabilitySelectionRequired: false, visualFormats: [], treatmentPresets: [], subtitlePresets: [], brandAssets: [], stylePacks: [], defaults: DEFAULTS, ...more });
const mine = library([brand("brand-1", "บ้านสวนส่งสุข")]);
const automatic = library([brand("brand-0", "คลิปแรก", { niche: "คลิปสั้น" })], { cap: 1, canCreate: false });

const person = { id: "person-1", role: "USER", name: "Fixture", plan: "PRO", effectivePlan: "PRO", minuteQuota: true, minutesLimit: 80, minutesUsed: 3, newLookAvailable: true, brandLibraryAllowed: true };

// ── The server ─────────────────────────────────────────────────────────────

type Answer = { status?: number; body: unknown };
type World = {
  me: Json; page: string; path: string; props: Json; html: string;
  library: unknown | "hold" | "refuse"; setup: "accept" | "refuse"; apply: Answer; match: Answer; projects: unknown[]; holdMe: boolean;
  held: (() => void)[]; log: { method: string; path: string; body: Json | null }[];
};
const worlds = new Map<string, World>();

async function answer(world: World, method: string, pathname: string, body: Json | null): Promise<Answer> {
  if (pathname === "/api/user/me") {
    if (world.holdMe) await new Promise<void>((resolve) => world.held.push(resolve));
    return { body: world.me };
  }
  if (pathname === "/api/brand-library") {
    if (world.library === "hold") await new Promise<void>((resolve) => world.held.push(resolve));
    if (world.library === "refuse") return { status: 500, body: { error: "โหลดคลังแบรนด์ไม่สำเร็จ" } };
    return { body: world.library };
  }
  if (pathname === "/api/brand-library/setup") {
    if (world.setup === "refuse") return { status: 422, body: { error: "ชื่อแบรนด์นี้ใช้ไม่ได้" } };
    world.library = library([brand("brand-9", (body?.payload as Json).name as string)]);
    return { body: { profileId: "brand-9", revisionId: "brand-9-r1", revision: 1, projectId: null } };
  }
  if (pathname === "/api/style-community/apply") return body?.target === "create"
    ? { body: { redirectUrl: `/dashboard?style=${body.useBrandColorsOverride ? "brand" : "catalog"}%3A${body.slug}` } }
    : world.apply;
  if (pathname === "/api/style-community/bookmarks") return { body: { bookmarked: body?.bookmarked } };
  if (pathname === "/api/style-community/match") return world.match;
  if (pathname === "/api/style-community/requests") return { status: 201, body: { request: { ...WISHES[0], id: "w3", title: body?.title, votedByMe: true, voteCount: 1 } } };
  if (pathname.endsWith("/vote")) return { body: { request: { ...WISHES[0], votedByMe: true, voteCount: 13 }, voted: true, voteCount: 13 } };
  if (pathname === "/api/editor-projects") return { body: { projects: world.projects } };
  if (pathname === "/api/updates") return { body: method === "PATCH" ? { ok: true } : { currentVersion: "v1", unreadCount: 0, unreadStyleDropCount: 0, attentionUpdate: null } };
  if (pathname === "/api/videos/jobs/active") return { body: { making: [], ready: [], failed: [] } };
  if (pathname === "/api/convert/first-clip") return { body: { show: false } };
  if (pathname === "/api/notifications") return { body: [] };
  return { body: {} };
}

const TYPES: Record<string, string> = { ".mp4": "video/mp4", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png" };
async function serve(req: IncomingMessage, res: ServerResponse) {
  const { pathname } = new URL(req.url ?? "/", "http://x");
  const send = (type: string, body: string | Buffer, status = 200) => { res.writeHead(status, { "Content-Type": type }); res.end(body); };
  const world = worlds.get(/case=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
  if (pathname === "/app.css") return send("text/css", appCss);
  if (pathname === "/app.js") return send("text/javascript", appJs);
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (pathname === "/api/telemetry") return send("application/json", "{}");
  if (pathname.startsWith("/api/")) {
    if (!world) return send("application/json", "{}");
    const body = raw ? JSON.parse(raw) as Json : null;
    world.log.push({ method: req.method ?? "GET", path: pathname, body });
    const reply = await answer(world, req.method ?? "GET", pathname, body);
    return send("application/json", JSON.stringify(reply.body), reply.status);
  }
  const type = TYPES[path.extname(pathname)];
  if (type) {
    const file = path.join("public", decodeURIComponent(pathname));
    if (!existsSync(file)) return send("text/plain", "", 404);
    const whole = readFileSync(file);
    const from = /^bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1];
    if (from === undefined) return send(type, whole);
    res.writeHead(206, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${from}-${whole.length - 1}/${whole.length}` });
    return void res.end(whole.subarray(Number(from)));
  }
  return send("text/html;charset=utf-8", studioHtml(world?.html ?? ""));
}
const server = createServer((req, res) => { void serve(req, res).catch(() => res.destroy()); });
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address === "object");
const base = `http://127.0.0.1:${address.port}`;
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required"] });

// ── Opening a page ─────────────────────────────────────────────────────────

const blank = await browser.newPage();
await blank.goto(`${base}/`);
/** The server's HTML of these props: one after the other, they share the page. */
let drawing: Promise<unknown> = Promise.resolve();
function draw(what: { page: string; path: string; props: Json }): Promise<string> {
  const html = drawing.then(() => blank.evaluate((given) => {
    history.replaceState(null, "", given.path);
    Object.assign(window, { __page: given.page, __path: given.path, __props: given.props });
    return (window as unknown as { __ssr: () => string }).__ssr();
  }, what as { page: string; path: string; props: never }));
  drawing = html;
  return html;
}

type Options = Partial<Pick<World, "library" | "setup" | "apply" | "match" | "projects" | "holdMe">> & {
  what?: { page: string; path: string; props: Json }; look?: "poster" | "classic"; width?: number; height?: number; query?: string; still?: boolean; remembered?: boolean; netErrors?: boolean;
};
const OPENED = { redirectUrl: "/video-editor?projectId=p-1&appliedStyle=x" };
let count = 0;
async function open(options: Options = {}) {
  const id = String(count += 1);
  const what: NonNullable<Options["what"]> = options.what ?? wall();
  const world: World = {
    me: person, library: mine, setup: "accept", apply: { body: OPENED }, projects: [], holdMe: false, held: [], log: [], ...what,
    match: { body: { matches: [{ slug: clips[2].slug, thaiTitle: clips[2].thaiTitle, reasonsThai: ["เหมาะกับเรื่องเล่า"] }], proUpgradeSuggestion: null } },
    ...Object.fromEntries(Object.entries(options).filter(([key]) => ["library", "setup", "apply", "match", "projects", "holdMe"].includes(key))),
    html: await draw(what),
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
  await (await page.createCDPSession()).send("Emulation.setFocusEmulationEnabled", { enabled: true });
  if (options.still) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  await page.evaluateOnNewDocument((given) => {
    if (given.remembered) localStorage.setItem("studio-look-available", "1");
    if (given.look === "classic") localStorage.setItem("studio-look-preference", "classic");
    Object.assign(window, { __page: given.page, __path: given.path, __props: given.props });
  }, { page: what.page, path: what.path, props: what.props as never, look: options.look ?? "poster", remembered: options.remembered !== false });
  await page.goto(`${base}${what.path}${options.query ?? ""}`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  const close = async () => {
    assert.deepEqual(problems, [], "errors in the browser");
    assert.deepEqual(await hydrationProblems(page), [], "React had to repair the server HTML");
    worlds.delete(id);
    await context.close();
  };
  // A page that uses its style by itself may be on its way to the editor by now.
  if ((options.look ?? "poster") === "poster" && !options.holdMe && !what.props.autoApply) await page.waitForSelector(".st-view > *");
  return { page, world, close };
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function becomes<T>(read: () => T | Promise<T>, wanted: T, name?: string) {
  const end = Date.now() + PATIENCE;
  let now = await read();
  while (!isDeepStrictEqual(now, wanted) && Date.now() < end) { await wait(40); now = await read(); }
  assert.deepEqual(now, wanted, name);
}
const land = (page: Page) => page.evaluate(async () => {
  await document.fonts.ready;
  for (const animation of document.getAnimations()) if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
  // A tab behind the others may get no frames: a short time stands in for them.
  await new Promise<void>((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())); setTimeout(resolve, 400); });
});
/** Presses what is read out with this name, or stands there with these words. */
async function press(page: Page, name: string, inside = "main, dialog") {
  await page.waitForFunction((wanted, root) => {
    const node = [...document.querySelectorAll<HTMLElement>(root)].flatMap((part) => [...part.querySelectorAll<HTMLElement>("button, a, label, summary")])
      .find((part) => (part.getAttribute("aria-label") ?? part.textContent ?? "").trim() === wanted && part.getClientRects().length > 0 && !(part as HTMLButtonElement).disabled);
    node?.click();
    return Boolean(node);
  }, {}, name, inside);
}
const type = async (page: Page, selector: string, text: string) => { await page.waitForSelector(selector, { visible: true }); await page.focus(selector); await page.keyboard.type(text); };
const sent = (world: World) => world.log.filter((entry) => entry.method !== "GET").map(({ method, path: to, body }) => ({ method, path: to, body }));
const away = (page: Page) => page.waitForSelector("#elsewhere").then(() => page.evaluate(() => location.pathname + location.search));
const events = (page: Page, name: string) => page.evaluate((wanted) => ((window as unknown as { __events?: [string, Json][] }).__events ?? []).filter(([event]) => event === wanted).map(([, more]) => more), name);
const brandReady = (page: Page) => page.waitForSelector(".st-card");

/** What must hold in every state and every window. */
async function fits(page: Page, name: string) {
  await land(page);
  await becomes(() => page.evaluate(() => {
    const wrong = new Set<string>();
    const view = document.querySelector<HTMLElement>(".st-view")!;
    const phone = window.innerWidth <= 760;
    if (document.documentElement.scrollWidth > window.innerWidth) wrong.add("the window scrolls sideways");
    if (view.scrollWidth > view.clientWidth) wrong.add(`the page is wider than the window by ${view.scrollWidth - view.clientWidth}`);
    const seen = (node: Element) => node.getClientRects().length > 0 && !node.closest(".sr-only") && getComputedStyle(node).visibility === "visible";
    const rgb = (text: string) => (text.match(/[\d.]+/g) ?? []).map(Number);
    const light = ([r, g, b]: number[]) => [r, g, b].map((part) => part / 255).map((part) => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4)
      .reduce((sum, part, at) => sum + part * [.2126, .7152, .0722][at], 0);
    const words = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      const text = words.currentNode.textContent!.trim();
      const node = words.currentNode.parentElement!;
      if (!text || !seen(node) || node.closest(".pk-tt, svg, .st-cap, .st-lg, option")) continue;
      const style = getComputedStyle(node);
      if (parseFloat(style.fontSize) < 16) wrong.add(`"${text.slice(0, 30)}" is ${style.fontSize}`);
      if (/[\u{1F300}-\u{1FAFF}]/u.test(text)) wrong.add(`"${text.slice(0, 30)}" has an emoji`);
      // The paper of a cut-out button is painted by its ::before.
      let under: Element | null = node;
      let paper = "";
      while (under && !paper) {
        for (const part of [getComputedStyle(under), getComputedStyle(under, "::before")]) {
          const found = part.backgroundColor;
          if (!paper && found && rgb(found)[3] !== 0 && (part.content !== "none" || !(part as unknown as { pseudo?: string }).pseudo)) paper = found;
        }
        under = under.parentElement;
      }
      if (node.closest(".pk-go")) paper = node.closest("button:disabled") ? "rgb(217, 205, 189)" : "rgb(0, 213, 200)";
      const [one, two] = [light(rgb(style.color)), light(rgb(paper || "rgb(255, 248, 238)"))].sort((a, b) => b - a);
      if ((one + .05) / (two + .05) < 4.5) wrong.add(`"${text.slice(0, 30)}" is hard to read: ${style.color} on ${paper}`);
      const box = node.getBoundingClientRect();
      if (!node.closest(".st-grp, .pt") && (box.right > window.innerWidth + 1 || box.left < -1)) wrong.add(`"${text.slice(0, 30)}" is cut off (${Math.round(box.left)} to ${Math.round(box.right)})`);
    }
    for (const node of view.querySelectorAll<HTMLElement>("a, button, input:not([type=checkbox]), select, textarea")) {
      if (!seen(node)) continue;
      const box = node.getBoundingClientRect();
      if (box.height < 43.5 || box.width < 43.5) wrong.add(`${(node.getAttribute("aria-label") ?? node.textContent ?? node.tagName).trim().slice(0, 30)} is ${Math.round(box.width)}x${Math.round(box.height)}`);
      if (!(node.getAttribute("aria-label") ?? node.textContent ?? "").trim() && !(node as HTMLInputElement).labels?.length) wrong.add(`a ${node.tagName} without a name`);
    }
    if ([...view.querySelectorAll(".pk-go")].filter(seen).length > 1) wrong.add("more than one main button");
    if (phone) {
      view.scrollTop = view.scrollHeight;
      const last = [...view.querySelectorAll("a, button")].filter(seen).at(-1)!.getBoundingClientRect();
      const edge = document.querySelector(".guest-catalog") ? innerHeight : document.querySelector(".pk-nav")!.getBoundingClientRect().top;
      if (last.bottom > edge) wrong.add("the menu lies over the last button");
      view.scrollTop = 0;
    }
    return [...wrong];
  }), [], name);
}
async function shot(page: Page, name: string, full = false) {
  if (!shots) return;
  await page.evaluate(async () => { await Promise.all([...document.images].filter((image) => image.getClientRects().length && image.getBoundingClientRect().top < innerHeight).map((image) => Promise.race([image.decode().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3_000))]))); });
  await wait(250);
  if (full) {
    const height = await page.evaluate(() => document.querySelector(".st-view")!.scrollHeight + innerHeight - document.querySelector(".st-view")!.clientHeight);
    const now = page.viewport()!;
    await page.setViewport({ ...now, height: Math.min(height, 7_000) });
    await wait(400);
    await page.screenshot({ path: path.join(shots, `${name}.png`) as `${string}.png` });
    await page.setViewport(now);
    if (now.width < 768) {
      await page.evaluate(() => { const view = document.querySelector(".st-view")!; view.scrollTop = view.scrollHeight; });
      await wait(200);
      await page.screenshot({ path: path.join(shots, `${name}-end.png`) as `${string}.png` });
      await page.evaluate(() => { document.querySelector(".st-view")!.scrollTop = 0; });
    }
  } else await page.screenshot({ path: path.join(shots, `${name}.png`) as `${string}.png` });
}

// ── The checks ─────────────────────────────────────────────────────────────

const WINDOWS: [number, number][] = [[1440, 900], [390, 844], [360, 740], [390, 667], [768, 1024], [1366, 600], [1024, 768], [1920, 1080]];
const checks: [string, () => Promise<void>][] = [];
const check = (name: string, run: () => Promise<void>) => { if (!only || only.test(name)) checks.push([name, run]); };

for (const [width, height] of WINDOWS) {
  check(`window ${width}x${height}: wall, brand, tools, one style, showcase`, async () => {
    const size = { width, height };
    const phone = width <= 760;
    const a = await open(size);
    if (!phone) await brandReady(a.page);
    await fits(a.page, "wall");
    assert.equal(await a.page.$eval(".st-sec-head .st-word", (a) => a.getAttribute("href")), "/styles/showcase");
    if (width === 390) {
      const peek = await a.page.$eval(".st-smp", (sample) =>
        document.querySelector(".pk-nav")!.getBoundingClientRect().top - sample.getBoundingClientRect().top);
      assert.ok(peek >= (height < 720 ? 44 : 120), `first samples have ${peek}px above the phone menu`);
    }
    await shot(a.page, `wall-${width}x${height}`);
    if (width === 1440 || width === 390) await shot(a.page, `wall-full-${width}`, true);
    await press(a.page, "ตัวกรอง");
    await press(a.page, "ให้ AI ช่วยเลือก");
    await press(a.page, "ขอสไตล์ใหม่");
    await fits(a.page, "wall with everything open");
    if (width === 1440 || width === 390) await shot(a.page, `wall-open-full-${width}`, true);
    await a.close();
    for (const [name, lib] of [["yours", mine], ["none", library([])], ["choose", library([brand("b1", "หนึ่ง"), brand("b2", "สอง")], { availabilitySelectionRequired: true })], ["many", library([brand("b1", "ชื่อแบรนด์ที่ยาวมากจนต้องขึ้นบรรทัดใหม่หลายบรรทัด"), brand("b2", "สอง")], { canCreate: false, cap: 2 })]] as const) {
      const b = await open({ ...size, query: "?tab=brand", library: lib });
      await b.page.waitForSelector(name === "choose" ? ".st-first" : ".st-pair[data-act]");
      await fits(b.page, `brand ${name}`);
      await b.page.waitForFunction(() => !document.querySelector(".st-pair:not([data-act=rest])"));
      await shot(b.page, `brand-${name}-${width}x${height}`);
      await b.close();
    }
    for (const [name, what] of [["clip", one(withParts)], ["insert", one(insert)], ["locked", one(proClip, "FREE")], ["showcase", show()]] as const) {
      const c = await open({ ...size, what, projects: [{ id: "p-7", title: "ขนมครกหน้าร้านตอนเช้า", status: "draft" }] });
      await fits(c.page, name);
      await shot(c.page, `${name}-${width}x${height}`);
      if (width === 1440 || width === 390) await shot(c.page, `${name}-full-${width}`, true);
      await c.close();
    }
  });
}

check("guest catalog: no brand, account tabs or private requests", async () => {
  const what = wall("FREE");
  what.props.viewer.authenticated = false;
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const { page, world, close } = await open({ what, width, height });
    await fits(page, "guest");
    assert.equal(await page.$(".st-brd, a[href='/brands'], a[href='/my-templates']"), null);
    assert.equal(await page.$eval(".st-ac button", (b) => b.textContent?.trim()), "เข้าสู่ระบบ");
    assert.deepEqual(world.log.map((entry) => entry.path).filter((url) => /^\/api\/(?:brand-library|updates|user\/me)/.test(url)), []);
    await shot(page, `guest-${width}x${height}`);
    await close();
  }
});

check("brand: loading, did not work, try again", async () => {
  const a = await open({ library: "hold" });
  await a.page.waitForFunction(() => document.querySelector(".st-brd")?.textContent?.includes("กำลังเปิดแบรนด์ของคุณ"));
  await fits(a.page, "loading"); await shot(a.page, "brand-loading-1440x900");
  a.world.held.splice(0).forEach((go) => go());
  await a.close();
  const b = await open({ library: "refuse", netErrors: true });
  await b.page.waitForFunction(() => document.querySelector(".st-brd [role=alert]")?.textContent === "โหลดคลังแบรนด์ไม่สำเร็จ");
  await fits(b.page, "refused"); await shot(b.page, "brand-failed-1440x900");
  b.world.library = mine;
  await press(b.page, "ลองอีกครั้ง");
  await brandReady(b.page);
  await b.close();
});

/** The same thing done in both looks sends the same requests and ends on the same page. */
async function same(name: string, options: Options, classic: (page: Page) => Promise<void>, poster: (page: Page) => Promise<void>, done: (world: World) => boolean) {
  const results: unknown[] = [];
  for (const look of ["classic", "poster"] as const) {
    const { page, world, close } = await open({ ...options, look });
    await becomes(() => page.evaluate(() => Boolean(document.querySelector(".st"))), look === "poster");
    await (look === "classic" ? classic : poster)(page);
    await becomes(() => done(world), true, `${name}: sent in the ${look} look`);
    await wait(150);
    results.push(sent(world));
    await close();
  }
  const expected = results[0] as ReturnType<typeof sent>;
  assert.deepEqual(results[1], expected.map((entry) =>
    (name === "one" || name === "use") && entry.path.endsWith("/apply")
      ? { ...entry, body: { ...entry.body, target: "create" } } : entry), `${name}: requests`);
}
const posted = (to: string) => (world: World) => sent(world).some((entry) => entry.path.endsWith(to));

check("same requests: use a style, open the page it answers", async () => {
  const [first] = popular;
  const what = wall();
  const title = clips[0].thaiTitle;
  await same("use", { what }, (page) => page.evaluate((slug) => {
    const card = [...document.querySelectorAll<HTMLElement>("main article, main div")].filter((node) => node.querySelector(`a[href="/styles/${slug}"]`)).at(-1)!;
    let node: HTMLElement | null = card;
    while (node && ![...node.querySelectorAll("button")].some((button) => button.textContent?.includes("ใช้สไตล์"))) node = node.parentElement;
    [...node!.querySelectorAll("button")].find((button) => button.textContent?.includes("ใช้สไตล์"))!.click();
  }, first), async (page) => {
    await page.click(`.st-smp[data-style-slug="${first}"]`);
    await page.waitForFunction((name) => document.querySelector(".st-pick h3")?.textContent === name, {}, title);
    await press(page, "ใช้สไตล์นี้");
    assert.equal(await away(page), `/dashboard?style=catalog%3A${first}`);
  }, posted("/apply"));
});

check("same requests: save, let the AI choose, vote, wish", async () => {
  await same("vote", {}, (page) => page.evaluate(() => { const board = document.querySelector("#style-requests")!; [...board.querySelectorAll<HTMLElement>("button")].find((node) => node.textContent?.includes("12"))!.click(); }),
    (page) => page.click(".st-vote"), posted("/vote"));
  await same("wish", {}, async (page) => {
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#style-requests button")].find((node) => node.textContent?.includes("ขอสไตล์"))!.click());
    await type(page, "#style-requests input[type=text], #style-requests input:not([type])", "เรื่องผีในโรงเรียน");
    await page.evaluate(() => document.querySelector("#style-requests form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  }, async (page) => {
    await press(page, "ขอสไตล์ใหม่");
    await type(page, "#st-wish-form input[type=text]", "เรื่องผีในโรงเรียน");
    await press(page, "ส่งคำขอ");
  }, posted("/requests"));
  await same("match", {}, async (page) => {
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main button")].find((node) => node.textContent?.includes("AI"))!.click());
    await type(page, "main textarea", "เล่าเรื่องผีไทย");
    await page.evaluate(() => document.querySelector("main textarea")!.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  }, async (page) => {
    await press(page, "ให้ AI ช่วยเลือก");
    await type(page, "#st-match-text", "เล่าเรื่องผีไทย");
    await press(page, "เลือกสไตล์ให้");
    await page.waitForFunction(() => document.querySelector("#st-match .st-why")?.textContent === "เหมาะกับเรื่องเล่า");
    await page.click("#st-match .st-smp");
    await page.waitForFunction((name) => document.querySelector(".st-pick h3")?.textContent === name, {}, clips[2].thaiTitle);
  }, posted("/match"));
});

check("same requests: one style, its own colours, into a clip that is there", async () => {
  const colours = (page: Page) => page.evaluate(() => (document.querySelector("main input[type=checkbox]") as HTMLElement).click());
  await same("one", { what: one(withParts) }, async (page) => {
    await colours(page);
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main button")].find((node) => node.textContent?.includes("ใช้สไตล์นี้สร้างคลิปใหม่"))!.click());
  }, async (page) => { await colours(page); await press(page, "ใช้สไตล์นี้"); assert.equal(await away(page), `/dashboard?style=brand%3A${withParts.slug}`); }, posted("/apply"));
  const projects = [{ id: "p-7", title: "ขนมครก", status: "draft" }, { id: "p-8", title: "ทิ้งแล้ว", status: "archived" }];
  const put = async (page: Page) => {
    await page.waitForFunction(() => [...document.querySelectorAll("main select option")].some((node) => node.getAttribute("value") === "p-7"));
    assert.equal(await page.evaluate(() => document.querySelector("main select option[value='p-8']")), null);
    await page.select("main select:has(option[value='3']):not(:has(option[value='p-7']))", "3");
  };
  await same("into a clip", { what: one(insert), projects }, async (page) => { await put(page); await press(page, "นำไปใส่โปรเจกต์นี้"); }, async (page) => { await put(page); await press(page, "ใส่ในคลิปนี้"); }, posted("/apply"));
  await same("save one", { what: one(withParts) }, (page) => press(page, "บันทึกสไตล์นี้"), (page) => press(page, "บันทึกสไตล์นี้ไว้"), posted("/bookmarks"));
});

check("only the look on the screen sends by itself, once, also before the account has answered", async () => {
  for (const remembered of [true, false]) {
    for (const look of ["poster", "classic"] as const) {
      const a = await open({ look, remembered, holdMe: !remembered });
      if (!remembered) {
        await wait(400);
        assert.deepEqual(sent(a.world), [], "nothing is sent while the look is not known");
        a.world.holdMe = false;
        a.world.held.splice(0).forEach((go) => go());
      }
      await becomes(() => sent(a.world), [{ method: "PATCH", path: "/api/updates", body: { scope: "styles" } }]);
      await wait(300);
      assert.equal(sent(a.world).length, 1);
      assert.equal(await a.page.evaluate(() => Boolean(document.querySelector(".st"))), look === "poster");
      if (look === "classic") assert.equal(a.world.log.some((entry) => entry.path === "/api/brand-library"), false, "the old look does not ask for the brands");
      await a.close();
      const b = await open({ look, remembered, holdMe: !remembered, what: one(withParts, "PRO", { autoApply: true }) });
      if (!remembered) { b.world.holdMe = false; await becomes(() => b.world.held.length > 0, true); b.world.held.splice(0).forEach((go) => go()); }
      await becomes(() => sent(b.world).length, 1);
      await wait(300);
      assert.deepEqual(sent(b.world).map((entry) => entry.path), ["/api/style-community/apply"], "a style is used once after signing in");
      await b.close();
    }
  }
});

check("a locked style: what it says, the keyboard, and the way on", async () => {
  const a = await open({ what: wall("FREE") });
  await a.page.click(`.st-smp[data-style-slug="${proClip.slug}"]`);
  await a.page.waitForFunction((name) => document.querySelector(".st-pick h3")?.textContent === name, {}, proClip.thaiTitle);
  await a.page.focus(".st-pick .pk-go");
  await a.page.keyboard.press("Enter");
  await a.page.waitForFunction(() => document.activeElement?.textContent === "อัปเกรดเป็น Pro");
  await shot(a.page, "locked-sheet-1440x900");
  await a.page.keyboard.press("Escape");
  await a.page.waitForFunction(() => document.activeElement?.matches(".st-pick .pk-go"));
  await a.page.keyboard.press("Enter");
  await press(a.page, "ดูเฉพาะสไตล์ที่ใช้ได้ฟรี");
  await a.page.waitForFunction(() => /สไตล์$/.test(document.querySelector(".st-found [role=status]")?.textContent ?? ""));
  assert.equal(await a.page.$(`.st-many .st-smp[data-style-slug="${proClip.slug}"]`), null);
  assert.equal(posted("/apply")(a.world), false, "a locked style is never sent");
  await a.close();
  const b = await open({ what: one(proClip, "FREE") });
  await press(b.page, "ปลดล็อก Pro");
  await b.page.waitForFunction(() => document.activeElement?.textContent === "อัปเกรดเป็น Pro");
  await b.page.keyboard.press("Enter");
  assert.equal(await away(b.page), `/pricing?source=style_community&style=${proClip.slug}`);
  await b.close();
});

check("finding: topic, search, nothing found, clear", async () => {
  const { page, close } = await open();
  const before = await page.$$eval(".st-many .st-smp", (all) => all.length);
  await press(page, "ขายของ");
  await page.waitForFunction((n) => document.querySelectorAll(".st-many .st-smp").length < n, {}, before);
  assert.equal(await page.$eval(".st-grp [aria-pressed=true]", (node) => node.textContent), "ขายของ");
  assert.equal(await page.evaluate(() => document.querySelector(".st-pick h3")!.textContent === document.querySelector(".st-many .st-smp b")!.textContent), true, "the large one is the first of the topic");
  await type(page, ".st-find input", "ไม่มีคำนี้แน่");
  await page.waitForFunction(() => document.querySelector(".st-none"));
  await fits(page, "nothing found"); await shot(page, "wall-nothing-1440x900");
  await press(page, "ล้างตัวกรอง");
  await becomes(() => page.$$eval(".st-many .st-smp", (all) => all.length), before);
  await close();
});

check("phone: the two tabs by touch and keyboard, and the address keeps the rest", async () => {
  const { page, close } = await open({ width: 390, height: 844, query: "?from=menu&tab=brand" });
  await brandReady(page);
  const half = () => page.evaluate(() => [document.querySelector("[role=tab][aria-selected=true]")!.getAttribute("aria-label"), location.search, getComputedStyle(document.querySelector("#st-half-style")!).display]);
  assert.deepEqual(await half(), ["ตั้งค่าแบรนด์ด่วน", "?from=menu&tab=brand", "none"]);
  await page.focus("[role=tab][aria-selected=true]");
  await page.keyboard.press("ArrowLeft");
  await becomes(half, ["สไตล์", "?from=menu", "block"]);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "สไตล์");
  await press(page, "ตั้งค่าแบรนด์ด่วน");
  await becomes(half, ["ตั้งค่าแบรนด์ด่วน", "?from=menu&tab=brand", "none"]);
  await press(page, "แก้แบรนด์");
  assert.equal(await away(page), "/brands?brand=brand-1");
  await close();
});

check("the first brand: empty, refused, saved, and the automatic one gets a name", async () => {
  const a = await open({ library: library([]), setup: "refuse", netErrors: true });
  await press(a.page, "เริ่มแบรนด์");
  await a.page.waitForFunction(() => document.querySelector("#st-brand-wrong")?.textContent === "ใส่ชื่อแบรนด์ก่อน" && document.activeElement?.id === "st-brand-name");
  assert.deepEqual(sent(a.world).filter((entry) => entry.path.includes("setup")), []);
  await a.page.keyboard.type("ครัวบ้านทุ่ง");
  await a.page.keyboard.press("Enter");
  await a.page.waitForFunction(() => document.querySelector("#st-brand-wrong")?.textContent === "ชื่อแบรนด์นี้ใช้ไม่ได้");
  await fits(a.page, "refused brand"); await shot(a.page, "brand-refused-1440x900");
  a.world.setup = "accept";
  await press(a.page, "เริ่มแบรนด์");
  await a.page.waitForFunction(() => document.querySelector(".st-card h3")?.textContent === "ครัวบ้านทุ่ง");
  await a.page.waitForFunction(() => document.querySelector(".st [role=status]")?.textContent === "บันทึกแล้ว ทุกคลิปใหม่ใช้แบรนด์ ครัวบ้านทุ่ง");
  await shot(a.page, "brand-saved-1440x900");
  const [, again] = sent(a.world).filter((entry) => entry.path.includes("setup")).map((entry) => entry.body as { action: string; profileId?: string; payload: Json });
  assert.deepEqual([again.action, again.profileId, again.payload.name], ["save", undefined, "ครัวบ้านทุ่ง"]);
  assert.deepEqual(Object.keys(again.payload).sort(), Object.keys(createBrandSetupSeed(DEFAULTS, [])).sort(), "every field of a brand");
  assert.deepEqual([(await events(a.page, "brand_setup_started")).length, (await events(a.page, "brand_setup_completed")).length], [1, 1]);
  await a.close();
  const b = await open({ library: automatic });
  await type(b.page, "#st-brand-name", "ร้านใหม่");
  await b.page.keyboard.press("Enter");
  await b.page.waitForSelector(".st-card");
  const named = sent(b.world).find((entry) => entry.path.includes("setup"))!.body as Json;
  assert.deepEqual([named.profileId, named.expectedRevision], ["brand-0", 1]);
  await b.close();
});

check("clips: a tap counts as watched once, a mouse does not, and stillness is kept", async () => {
  const a = await open();
  const second = `.st-many .st-smp[data-style-slug="${popular[1]}"]`;
  await a.page.hover(second);
  await a.page.waitForSelector(`${second} video[data-on]`);
  assert.deepEqual(await events(a.page, "style_preview_played"), []);
  await a.page.click(second);
  await becomes(() => events(a.page, "style_preview_played"), [{ slug: popular[1], example: "original", surface: "library" }]);
  await press(a.page, `หยุดตัวอย่าง ${clips[1].thaiTitle}`);
  await press(a.page, `เล่นตัวอย่าง ${clips[1].thaiTitle}`);
  await a.page.waitForSelector(".st-big video[data-on]");
  await wait(150);
  assert.equal((await events(a.page, "style_preview_played")).length, 1);
  await a.close();
  const b = await open({ still: true });
  await brandReady(b.page);
  await b.page.hover(second);
  await wait(500);
  assert.deepEqual(await b.page.evaluate(() => [[...document.querySelectorAll("video")].filter((video) => !video.paused).length, document.querySelectorAll(".st-pair video").length, document.getAnimations().filter((one) => (one.effect as KeyframeEffect).target?.closest(".st")).length]), [0, 0, 0]);
  await b.close();
});

check("curated preview follows the versioned style from the wall to the detail page", async () => {
  const news = clips.find((row) => row.slug === "clip-news-fast")!;
  const featured = "/style-examples/new-route";
  const list = wall();
  list.props.popularSlugs = [news.slug, ...popular];
  const a = await open({ what: list });
  const tile = '.st-smp[data-style-slug="clip-news-fast"]';
  await a.page.waitForSelector(tile);
  assert.equal(await a.page.$eval(tile + " img", (node) => node.getAttribute("src")), featured + ".jpg");
  await a.page.click(tile);
  await a.page.waitForSelector(".st-big video[data-on]");
  assert.equal(await a.page.$eval(".st-big video", (node) => node.getAttribute("src")), featured + ".mp4");
  await becomes(() => events(a.page, "style_preview_played"), [{ slug: news.slug, example: "new-route", surface: "library" }]);
  await a.close();

  const b = await open({ what: one(news) });
  const source = () => b.page.$eval("video.st-watch", (node) => node.getAttribute("src"));
  assert.equal(await source(), featured + ".mp4");
  await press(b.page, "พาดหัวและซับ");
  assert.equal(await source(), "/style-type/news-fast.mp4");
  await press(b.page, "ต้นฉบับ");
  assert.equal(await source(), news.previewVideoUrl);
  await b.close();

  const c = await open({ what: one({ ...news, version: "v2.0.0" }) });
  assert.equal(await c.page.$eval("video.st-watch", (node) => node.getAttribute("src")), news.previewVideoUrl);
  await c.close();
});

check("a style study stays consistent on the wall, enlarged and in detail, with both alternatives available", async () => {
  const ghost = clips.find((row) => row.slug === "clip-thai-ghost")!;
  const study = "/style-studies/clip-thai-ghost";
  const a = await open({ still: true });
  const tile = '.st-smp[data-style-slug="clip-thai-ghost"]';
  await a.page.click(tile);
  await a.page.waitForSelector(`.st-big img[src="${study}.jpg"]`);
  assert.match(await a.page.$eval(".st-tx", (node) => node.textContent ?? ""), /เริ่มจากบทของคุณ/);
  assert.match(await a.page.$eval(".st-tx .st-soft", (node) => node.textContent ?? ""), /Pro ขึ้นไป · ใช้เครดิตภาพ AI/);
  assert.equal(await a.page.$eval(tile + " img", (node) => node.getAttribute("src")), study + ".jpg");
  await a.page.click(".st-enlarge");
  await a.page.waitForSelector(`dialog[open] video[src="${study}.mp4"][poster="${study}.jpg"]`);
  const caption = await a.page.$eval("dialog[open] p", (node) => node.innerText);
  assert.match(caption, /เรนเดอร์จาก HERO.*สมมติ.*ผลขึ้นกับบทและสื่อ/);
  await becomes(() => events(a.page, "style_preview_played"), [{ slug: ghost.slug, example: "study", surface: "library" }]);
  await a.close();

  // The public release has a film, while the seed only has a poster.
  const published = { ...ghost, previewVideoUrl: "/showcase/showcase-3.mp4" };
  const b = await open({ what: one(published) });
  const source = () => b.page.$eval("video.st-watch", (node) => node.getAttribute("src"));
  assert.equal(await source(), study + ".mp4");
  assert.equal(await b.page.$eval(".st-clip .st-soft", (node) => node.textContent), caption);
  assert.match(await b.page.$eval(".st-lead", (node) => node.textContent ?? ""), /เริ่มจากบทของคุณ/);
  assert.doesNotMatch(await b.page.$eval(".st-clip", (node) => node.textContent ?? ""), /Gemini|ไม่มีเสียง/);
  await b.page.$eval("video.st-watch", (video) => (video as HTMLVideoElement).play());
  await becomes(() => events(b.page, "style_preview_played"), [{ slug: ghost.slug, example: "study", surface: "detail" }]);
  await press(b.page, "พาดหัวและซับ");
  assert.equal(await source(), "/style-type/thai-ghost.mp4");
  assert.doesNotMatch(await b.page.$eval(".st-clip", (node) => node.textContent ?? ""), /เรนเดอร์จาก HERO/);
  await press(b.page, "ต้นฉบับ");
  assert.equal(await source(), published.previewVideoUrl);
  assert.doesNotMatch(await b.page.$eval(".st-clip", (node) => node.textContent ?? ""), /เรนเดอร์จาก HERO/);
  await press(b.page, "ตัวอย่างสไตล์");
  assert.equal(await source(), study + ".mp4");
  await b.close();

  const c = await open({ what: one({ ...published, version: "v2.0.0" }, "PRO", { initialExample: "study" }) });
  assert.equal(await c.page.$eval("video.st-watch", (node) => node.getAttribute("src")), published.previewVideoUrl);
  assert.equal(await c.page.$(".st-grp"), null);
  assert.equal(await c.page.$eval(".st-lead", (node) => node.textContent), published.tagline);
  await c.close();

  const classic = await open({ what: one(published), look: "classic" });
  await classic.page.waitForSelector(`video[src="${published.previewVideoUrl}"]`);
  assert.equal(await classic.page.$('[src^="/style-studies/"]'), null);
  await classic.close();
});

check("an insert study keeps the original poster available", async () => {
  const stat = rows.find((row) => row.slug === "insert-stat-card-pop")!;
  const { page, close } = await open({ what: one(stat) });
  await page.waitForSelector('video.st-watch[src="/style-studies/insert-stat-card-pop.mp4"]');
  assert.match(await page.$eval(".st-clip", (node) => node.textContent ?? ""), /ตัวเลขสมมติ/);
  assert.match(await page.$eval(".st-lead", (node) => node.textContent ?? ""), /เมื่อตรวจพบตัวเลขในบท/);
  await press(page, "ภาพต้นฉบับ");
  assert.equal(await page.$eval(".st-big img", (node) => node.getAttribute("src")), stat.previewPosterUrl);
  await close();
});

check("study requirements follow the chosen style, including clips outside the seed batch", async () => {
  const list = wall("PRO", { modeTab: "all_new" });
  const items = list.props.initialItems;
  const clip = items.find((item) => item.slug === "clip-thai-ghost")!;
  items.push(
    { ...clip, slug: "clip-creator-cutaway-painpoint", subKind: "real_person", presentationMode: "real_person" },
    { ...clip, slug: "clip-tiktok-affiliate-unboxing" },
  );
  const { page, close } = await open({ what: list, width: 390, height: 667, still: true });
  for (const [slug, requirement] of [
    ["clip-creator-cutaway-painpoint", /คลิปคนพูด/],
    ["clip-tiktok-affiliate-unboxing", /คลิปสินค้าจริง/],
    ["clip-avatar-expert-bento", /เลือกอวตารก่อนยืนยัน/],
    ["insert-headline-viral-hook", /ใส่พาดหัว.*บท/],
    ["motion-chat-notification-stack", /ยอดและรีวิวสมมติ/],
    ["motion-paper-evidence-dossier", /ธีมทั้งคลิป.*ช่วงแรก.*ต้องมีคำพูด/],
  ] as const) {
    await page.click(`.st-smp[data-style-slug="${slug}"]`);
    await page.waitForSelector(`.st-big img[src="/style-studies/${slug}.jpg"]`);
    assert.match(await page.$eval(".st-tx", (node) => node.textContent ?? ""), requirement);
  }
  await fits(page, "motion study on a short phone");
  await shot(page, "study-library-390");
  await page.click(".st-enlarge");
  await page.waitForSelector("dialog[open] video");
  assert.ok(await page.$eval("dialog[open] p", (node) => node.getBoundingClientRect().bottom <= innerHeight));
  await shot(page, "study-expanded-390");
  await close();
});

check("motion study applies a theme and first insert to a new clip, only the selected window to a draft", async () => {
  const row = rows.find((item) => item.slug === "motion-paper-evidence-dossier")!;
  for (const existing of [false, true]) {
    const { page, world, close } = await open({ what: one(row), projects: existing ? [{ id: "p-7", title: "เรื่องเล่า", status: "draft" }] : [] });
    assert.match(await page.$eval(".st-lead", (node) => node.textContent ?? ""), /ธีมทั้งคลิป.*ช่วงแรก.*ต้องมีคำพูด/);
    if (existing) {
      await page.waitForSelector(".st-put");
      assert.match(await page.$eval(".st-put", (node) => node.textContent ?? ""), /1 ช่วงที่มีคำพูด/);
      await page.select(".st-put label:last-of-type select", "2");
      await shot(page, "study-existing");
    }
    await press(page, existing ? "ใส่ในคลิปนี้" : "เริ่มคลิปใหม่ด้วยชิ้นนี้");
    await away(page);
    assert.deepEqual(sent(world).filter((req) => req.path.endsWith("/apply")).map((req) => req.body), [{
      slug: row.slug, telemetrySession: "session-1", projectId: existing ? "p-7" : null,
      ...(existing ? { targetWindowIndex: 2 } : {}),
    }]);
    await close();
  }
});

check("a still-only clip style previews its typography without hiding cost or implying sound", async () => {
  const documentary = clips.find((row) => row.slug === "clip-ai-tech-doc")!;
  const a = await open({ width: 390, height: 844, still: true });
  const tile = '.st-smp[data-style-slug="clip-ai-tech-doc"]';
  await a.page.click(tile);
  await a.page.waitForSelector('.st-big img[src="/style-type/ai-tech-doc.jpg"]');
  assert.match(await a.page.$eval(".st-pick .st-tx", (node) => node.textContent ?? ""), /ใช้เครดิตภาพ AI/);
  assert.equal(await a.page.$eval(".st-pick video", (node) => node.hasAttribute("src")), false);
  await a.page.click(".st-enlarge");
  await a.page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>("dialog.st-viewer[open] video");
    return video && video.clientWidth >= 340 && video.currentTime > 0.5;
  });
  await shot(a.page, "expanded-390");
  await a.page.keyboard.press("Escape");
  await a.page.waitForSelector(".st-viewer video", { hidden: true });
  assert.equal(await a.page.evaluate(() => document.activeElement?.matches(".st-enlarge")), true);
  await a.page.click(".st-enlarge");
  await a.page.click(".st-viewer button");
  await a.page.waitForSelector(".st-viewer video", { hidden: true });
  await a.close();
  const b = await open({ what: one(documentary) });
  await b.page.waitForSelector('video.st-watch[src="/style-type/ai-tech-doc.mp4"]');
  assert.match(await b.page.$eval(".st-clip", (node) => node.textContent ?? ""), /ไม่มีเสียง/);
  await b.close();
});

check("showcase: next clip plays, is counted once and stands in the address", async () => {
  const { page, world, close } = await open({ what: show() });
  const title = () => page.$eval(".st-about h2", (node) => node.textContent);
  const first = await title();
  await press(page, "คลิปถัดไป");
  await page.waitForFunction((was) => document.querySelector(".st-about h2")!.textContent !== was, {}, first);
  await becomes(async () => (await events(page, "style_preview_played")).length, 1);
  assert.match(await page.evaluate(() => location.search), /^\?example=[a-z0-9-]+$/);
  await press(page, "ใช้สไตล์นี้");
  assert.match(await away(page), /^\/dashboard\?style=catalog%3A[a-z0-9-]+$/);
  assert.equal(sent(world).length, 1);
  await close();
});

// ── Running them ───────────────────────────────────────────────────────────

const began = Date.now();
const failed: string[] = [];
const queue = [...checks];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, run] = next;
    const from = Date.now();
    await run().then(() => console.log(`  ok   ${name} (${Date.now() - from} ms)`), (error) => {
      failed.push(name);
      console.error(`  FAIL ${name}\n${error?.stack ?? error}`);
    });
  }
}));
await browser.close();
server.close();
server.closeAllConnections();
console.log(`${checks.length - failed.length} of ${checks.length} checks passed in ${Math.round((Date.now() - began) / 1000)} s`);
process.exit(failed.length || !checks.length ? 1 : 0);
