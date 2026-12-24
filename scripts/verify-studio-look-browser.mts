/**
 * The new frame in a real browser: the page inside never remounts when the look
 * changes, the server HTML hydrates cleanly, and the menu fits every screen. Then what the menu
 * says about clips: the lamp, the slip and the title of the tab (redesign step 3).
 * Run: npm run verify:studio-look-browser   (STUDIO_LOOK_SHOTS=<dir> also saves pictures,
 * STUDIO_LOOK_ONLY=<pattern> runs only the checks of the clips with such a name)
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import puppeteer, { type Page } from "puppeteer";
import { bundleStudio, hydrationProblems, serverHtml, studioHtml } from "./studio-browser-harness.mts";
import { eventReader } from "./studio-events.mts";

const shots = process.env.STUDIO_LOOK_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const only = process.env.STUDIO_LOOK_ONLY ? new RegExp(process.env.STUDIO_LOOK_ONLY) : null;
// The toast host as the root layout has it.
const toaster = /<Toaster\s[\s\S]*?\n {10}\/>/.exec(readFileSync("src/app/layout.tsx", "utf8").replaceAll("\r\n", "\n"))?.[0];
assert.ok(toaster, "the toast host is in the root layout");

const { appJs, appCss } = await bundleStudio(`
import { useEffect } from "react";
import { Toaster } from "sonner";
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
import { tellStarted } from "./src/components/create/started-toast";
import { rememberClipOpened, rememberClipTold } from "./src/lib/opened-clips";
import { clipStarted } from "./src/lib/use-active-clips";
if (typeof window !== "undefined") {
  window.__clips = { clipStarted, rememberClipOpened, rememberClipTold };
  window.__tellStarted = (clip) => tellStarted(clip, { push: (href) => window.__go(href) });
}
function Body() {
  useEffect(() => { window.__mounts = (window.__mounts ?? 0) + 1; }, []);
  return <div id="body"><button type="button" id="first" className="h-11">ปุ่มบนสุดของหน้า</button><h1 className="text-2xl font-bold">เนื้อหาเดิมของหน้า</h1>
    {Array.from({ length: 40 }, (_, i) => <p key={i} className="py-2 text-sm">บรรทัดที่ {i + 1}</p>)}<p id="last">บรรทัดสุดท้าย</p></div>;
}
const tree = <><DashboardLayout><Body /></DashboardLayout>${toaster}</>;`);

const team = {
  role: "ADMIN", name: "Fixture", plan: "PRO", effectivePlan: "PRO", minuteQuota: true, minutesLimit: 100, minutesUsed: 12,
  internalAiTester: true, templateTeam: true, heroScriptAllowed: true, newLookAvailable: true,
};
let me: Record<string, unknown> = team;
/** The server renders each path by itself; a page is hydrated from the HTML of its own path. */
const PATHS = ["/dashboard", "/making/job-1", "/styles", "/brands"];
let ssr: Record<string, string> = {};
/** Turns on everything the frame can put around a page: two strips, a piece of news and the upgrade ask. */
let strips = false;
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const owing = { trialEndsAt: inDays(3), subStatus: "past_due", planExpiresAt: inDays(3) };
const news = {
  id: "news-1", version: "v1", title: "ประกาศทดสอบ", summary: "ข้อความทดสอบ", importance: "BANNER", isPinned: false,
  targetPath: null, ctaLabel: null, ctaHref: null, publishedAt: inDays(-1), unread: true,
};
const ask = {
  show: true, monthlyPriceThb: 599, annualMonthlyThb: 499, founding: null,
  benefits: { storageDays: 30, minutesPerMonth: 100, monthlyCredits: 100 },
};
const notes = [{ id: "note-1", type: "VIDEO_COMPLETED", title: "ทดสอบ", body: "ทดสอบ", read: false, createdAt: inDays(-1) }];
/** What the server knows about the clips of one browser, and what that browser asked. */
type Clip = { jobId: string; projectId: string | null; title: string; at: string };
type World = {
  me: Record<string, unknown>; making: Clip[]; ready: Clip[]; failed: Clip[]; status: number;
  /** When each question about the clips came, and which projects were marked as opened. */
  asked: number[]; opened: string[];
  /** Real milliseconds until the answer is sent. It says what was true when it was asked. */
  slow: number;
  /** Questions get no answer, and the connection stays open. */
  silent: boolean;
  /** The sign-in has run out: 401, until the question comes with a new token. */
  runOut: boolean;
};
const worlds = new Map<string, World>();
const counted = eventReader();
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://x");
  const send = (type: string, body: string | Buffer) => { res.writeHead(200, { "Content-Type": type }); res.end(body); };
  if (pathname === "/app.js") return send("text/javascript", appJs);
  if (pathname === "/app.css") return send("text/css", appCss);
  if (pathname === "/brand/logo-row.svg") return send("image/svg+xml", readFileSync(`public${pathname}`));
  // Slower than the news, so a strip that does not wait for the look is caught.
  const world = worlds.get(/case=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
  if (world && pathname === "/api/user/me") return send("application/json", JSON.stringify(world.me));
  if (world && pathname === "/api/videos/jobs/active") {
    world.asked.push(Date.now());
    if (world.silent) return;
    const status = world.runOut && !req.headers.authorization ? 401 : world.status;
    const body = JSON.stringify(status === 200 ? { making: world.making, ready: world.ready, failed: world.failed } : { error: "fixture" });
    return void setTimeout(() => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(body); }, world.slow);
  }
  if (pathname === "/api/telemetry") {
    let body = "";
    req.on("data", (part) => { body += part; });
    req.on("end", () => { counted.keep(body); send("application/json", "{}"); });
    return;
  }
  if (world && req.method === "PATCH" && pathname.startsWith("/api/editor-projects/")) {
    let body = "";
    req.on("data", (part) => { body += part; });
    req.on("end", () => {
      world.opened.push(`${pathname.split("/").at(-1)} ${body}`);
      world.ready = world.ready.filter(({ projectId }) => projectId !== pathname.split("/").at(-1));
      send("application/json", "{}");
    });
    return;
  }
  if (pathname === "/api/user/me") return setTimeout(() => send("application/json", JSON.stringify(me)), 300);
  if (pathname === "/api/updates") return send("application/json", JSON.stringify({ currentVersion: "v1", unreadCount: 2, unreadStyleDropCount: 1, attentionUpdate: strips ? news : null }));
  if (pathname === "/api/convert/first-clip") return send("application/json", JSON.stringify(strips ? ask : { show: false }));
  if (pathname === "/api/notifications") return send("application/json", JSON.stringify(notes));
  if (pathname.startsWith("/api/")) return send("application/json", "{}");
  return send("text/html;charset=utf-8", studioHtml(ssr[pathname] ?? ""));
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address === "object");
const base = `http://127.0.0.1:${address.port}`;
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });

let failure: unknown;
let passed = 0;
const ok = (name: string) => { passed += 1; console.log(`  ok  ${name}`); };
try {
  const open = async (pathname: string, options: { width?: number; height?: number; remembered?: boolean; me?: Record<string, unknown>; strips?: boolean } = {}) => {
    strips = options.strips === true;
    me = { ...(options.me ?? team), ...(strips ? owing : {}) };
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error" && /hydrat|did not match|remount/i.test(message.text())) problems.push(message.text());
    });
    await page.setViewport({ width: options.width ?? 1440, height: options.height ?? 900 });
    // tsx wraps named functions in a helper the page does not have.
    await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
    if (options.remembered) await page.evaluateOnNewDocument(() => localStorage.setItem("studio-look-available", "1"));
    // The upgrade ask is due: an exported clip has been seen.
    if (strips) await page.evaluateOnNewDocument(() => sessionStorage.setItem("hero-first-clip-convert-armed", "1"));
    await page.evaluateOnNewDocument(() => {
      new MutationObserver(() => {
        if (document.body?.textContent?.includes("ประกาศทดสอบ")) (window as unknown as { __newsSeen: boolean }).__newsSeen = true;
      }).observe(document, { childList: true, subtree: true, characterData: true });
    });
    await page.goto(base + pathname, { waitUntil: "load" });
    const close = async () => {
      assert.ok(pathname === "/blank" || ssr[pathname], `${pathname}: no server HTML to hydrate from`);
      assert.deepEqual(await hydrationProblems(page), [], `${pathname}: React had to repair the server HTML`);
      await context.close();
    };
    return { page, problems, close };
  };
  const mounts = (page: Page) => page.evaluate(() => (window as unknown as { __mounts: number }).__mounts);
  const go = (page: Page, href: string) => page.evaluate((to) => (window as unknown as { __go: (href: string) => void }).__go(to), href);
  const poster = (page: Page) => page.waitForSelector(".pk-top", { timeout: 5_000 });
  /** Room kept free for the phone bar, on a normal page and on one that fills the screen itself. */
  const bottomRoom = (page: Page) => page.evaluate(() => {
    const main = document.querySelector("main")!;
    const normal = parseFloat(getComputedStyle(main).paddingBottom);
    document.getElementById("body")!.classList.add("ve-no-padding");
    const filled = parseFloat(getComputedStyle(main).paddingBottom);
    document.getElementById("body")!.classList.remove("ve-no-padding");
    return [normal, filled];
  });
  const pressText = (page: Page, selector: string, text: string) => page.evaluate((s, t) => {
    const node = [...document.querySelectorAll<HTMLElement>(s)].find((item) => item.textContent?.includes(t));
    if (!node) throw new Error(`nothing says ${t}`);
    node.click();
  }, selector, text);

  const blank = await open("/blank");
  ssr = await serverHtml(blank.page, PATHS);
  await blank.close();
  for (const pathname of PATHS) assert.ok(ssr[pathname].includes("data-classic-frame"), "the shared page HTML carries the old frame");

  if (!only) {
  {
    const { page, problems, close } = await open("/dashboard", { me: { ...team, role: "USER", newLookAvailable: false, internalAiTester: false } });
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(await page.$(".pk"), null, "a customer sees nothing of the new look");
    assert.ok(await page.$("aside[data-classic-frame]"), "the old sidebar is there");
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("[data-classic-frame]")!).visibility), "visible");
    assert.equal(await mounts(page), 1);
    for (const [width, room] of [[1440, [24, 0]], [900, [64, 64]], [390, [64, 64]]] as const) {
      await page.setViewport({ width, height: 900 });
      assert.deepEqual(await bottomRoom(page), room, `old frame at ${width}: same room at the bottom as before`);
    }
    assert.deepEqual(problems, []);
    await close();
    ok("a customer keeps the old frame");
  }
  /** What stands around the page. */
  const around = (page: Page) => page.evaluate(() => ({
    pastDue: Boolean(document.querySelector('[data-testid="past-due-banner"]')),
    trial: document.body.innerText.includes("ทดลอง PRO เหลืออีก"),
    news: document.body.innerText.includes("ประกาศทดสอบ"),
    ask: Boolean(document.getElementById("first-clip-convert-title")),
  }));
  const everything = { pastDue: true, trial: true, news: true, ask: true };
  const pastDueOnly = { pastDue: true, trial: false, news: false, ask: false };
  const allAround = async (page: Page) => {
    await page.waitForFunction(() => document.getElementById("first-clip-convert-title")
      && document.body.innerText.includes("ประกาศทดสอบ") && document.body.innerText.includes("ทดลอง PRO เหลืออีก")
      && document.querySelector('[data-testid="past-due-banner"]'), { timeout: 5_000 });
  };
  /** Waits until the upgrade ask has its answer, so "closed" is not just "not there yet". */
  const settled = async (page: Page) => {
    await page.waitForSelector('[data-testid="past-due-banner"]', { timeout: 5_000 });
    await page.waitForFunction(() => performance.getEntriesByName(`${location.origin}/api/convert/first-clip`).length > 0, { timeout: 5_000 });
    await new Promise((resolve) => setTimeout(resolve, 400));
  };
  const bar = (page: Page) => page.evaluate(() => ({
    ground: getComputedStyle(document.querySelector(".pk-top")!).backgroundColor,
    section: document.querySelector(".pk-nav [aria-current]")?.textContent,
    row: [...document.querySelectorAll(".pk-strip a")].map((node) => node.textContent),
  }));
  /** The unread dot of the profile, and the ground and the number of the bell. */
  const marks = (page: Page) => page.evaluate(() => {
    const bell = getComputedStyle(document.querySelector(".pk-bell button span")!);
    return { dot: getComputedStyle(document.querySelector(".pk-dot")!).backgroundColor, bell: [bell.backgroundColor, bell.color] };
  });
  const events = (page: Page) => page.evaluate(() => ((window as unknown as { __events?: [string][] }).__events ?? []).map(([name]) => name));
  const red = { ground: "rgb(255, 61, 31)", section: "สร้าง", row: [] };

  {
    const customer = { ...team, role: "USER", newLookAvailable: false, internalAiTester: false };
    const { page, problems, close } = await open("/dashboard", { me: customer, strips: true });
    await allAround(page);
    assert.equal(await page.$(".pk"), null);
    assert.deepEqual(await around(page), everything, "the old look keeps every strip and the upgrade ask");
    assert.equal(await mounts(page), 1);
    assert.deepEqual(problems, []);
    await close();
    ok("a customer sees everything on /dashboard as before");
  }
  for (const pathname of ["/dashboard", "/making/job-1"]) {
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      for (const remembered of [true, false]) {
        const { page, problems, close } = await open(pathname, { width, height, remembered, strips: true });
        await poster(page);
        await settled(page);
        const at = `${pathname} ${width}x${height} ${remembered ? "next" : "first"} visit`;
        assert.deepEqual(await bar(page), red, at);
        assert.deepEqual(await around(page), pastDueOnly, at);
        assert.ok(!(await page.evaluate(() => (window as unknown as { __newsSeen?: boolean }).__newsSeen)), `${at}: the news strip flashed`);
        await page.waitForSelector(".pk-dot");
        await page.waitForSelector(".pk-bell button span");
        assert.deepEqual(await marks(page), { dot: "rgb(255, 248, 238)", bell: ["rgb(11, 11, 11)", "rgb(255, 255, 255)"] }, `${at}: marks can be read on red`);
        assert.ok(!(await events(page)).includes("paywall_shown"), `${at}: the ask is not counted as shown`);
        assert.equal(await mounts(page), 1, `${at}: the page inside must not remount`);
        assert.deepEqual(problems, [], at);
        await close();
      }
    }
    ok(`${pathname}: red bar, no row, no promotion, past-due strip kept, page mounted once`);
  }
  {
    const { page, problems, close } = await open("/dashboard", { remembered: true, strips: true });
    await poster(page);
    await settled(page);
    await go(page, "/hero-script");
    await allAround(page);
    assert.deepEqual(await around(page), everything, "the other pages keep theirs, the held ask comes");
    assert.deepEqual(await bar(page), {
      ground: "rgb(255, 248, 238)", section: "สร้าง", row: ["สร้างคลิป", "ตัดต่อแบบละเอียด", "เขียนสคริปต์"],
    });
    await go(page, "/dashboard");
    await page.waitForSelector(".pk-on-red");
    assert.deepEqual(await around(page), pastDueOnly);
    await page.focus(".pk-me");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".pk-menu");
    await pressText(page, ".pk-menu [role=menuitem]", "กลับไปหน้าตาเดิม");
    await allAround(page);
    assert.deepEqual(await around(page), everything, "back on the old look, /dashboard is as before");
    assert.equal(await mounts(page), 1, "none of this remounts the page inside");
    assert.deepEqual(problems, []);
    await close();
    ok("leaving and coming back to a redrawn page, and going back to the old look");
  }
  if (shots) {
    for (const [name, pathname] of [["dashboard", "/dashboard"], ["making", "/making/job-1"]]) {
      for (const [device, width, height] of [["computer", 1440, 900], ["phone", 390, 844]] as const) {
        const { page, close } = await open(pathname, { width, height, remembered: true });
        await poster(page);
        await page.waitForSelector(".pk-dot");
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: path.join(shots, `frame-${name}-${device}.png`) as `${string}.png` });
        await close();
      }
    }
  }

  {
    const { page, problems, close } = await open("/dashboard");
    await poster(page);
    assert.equal(await mounts(page), 1, "the page inside must not remount when the look arrives");
    assert.equal(await page.$("[data-classic-frame]"), null);
    assert.deepEqual(problems, []);
    await close();
    ok("first visit: the look arrives without remounting the page");
  }
  {
    const { page, problems, close } = await open("/dashboard", { remembered: true });
    await poster(page);
    assert.equal(await mounts(page), 1);
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute("data-look-pending")), false);
    assert.deepEqual(problems, [], "no hydration mismatch");

    await page.evaluate(() => (window as unknown as { __go: (href: string) => void }).__go("/admin/users"));
    await page.waitForSelector("aside[data-classic-frame]");
    assert.equal(await page.$(".pk"), null, "admin keeps the old frame");
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("[data-classic-frame]")!).visibility), "visible");
    await page.evaluate(() => (window as unknown as { __go: (href: string) => void }).__go("/brands"));
    await poster(page);
    assert.equal(await page.$eval(".pk-nav [aria-current]", (node) => node.textContent), "สไตล์และแบรนด์");
    assert.equal(await page.$eval(".pk-strip [aria-current]", (node) => node.textContent), "แบรนด์ของฉัน");

    await page.focus(".pk-me");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".pk-menu");
    // The minutes come with their own request, which a busy computer answers after the menu is open.
    await page.waitForFunction(() => document.querySelector(".pk-menu")?.textContent?.includes("เหลือ 88 นาที"), { timeout: 5_000 });
    const menu = await page.$eval(".pk-menu", (node) => (node as HTMLElement).innerText);
    for (const words of ["เหลือ 88 นาที", "แพ็กเกจ PRO", "แพ็กเกจและราคา", "ตั้งค่า", "วิธีใช้งาน", "อัปเดต", "ใหม่ 2", "AI Studio", "แอดมิน", "ติดต่อทีมช่วยเหลือ", "Affiliate", "กลับไปหน้าตาเดิม", "ออกจากระบบ"]) {
      assert.ok(menu.includes(words), `profile menu says ${words}`);
    }
    await page.keyboard.press("Escape");
    await page.waitForSelector(".pk-menu", { hidden: true });
    // Esc gives the focus back to the button, one tick after the menu is gone.
    await page.waitForFunction(() => document.activeElement?.className === "pk-me", { timeout: 2_000 });

    await page.keyboard.press("Enter");
    await page.waitForSelector(".pk-menu");
    await pressText(page, ".pk-menu [role=menuitem]", "ติดต่อทีมช่วยเหลือ");
    await page.waitForFunction(() => !document.querySelector(".pk-menu") && getComputedStyle(document.body).pointerEvents !== "none");
    const dialog = await page.waitForFunction(() => {
      const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      return top && !top.closest("main, .pk") ? top.closest(".fixed") : null;
    }, { timeout: 3_000 });
    assert.ok(dialog.asElement(), "the help window opens on top and can be used");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest("main"));

    await page.focus(".pk-me");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".pk-menu");
    await pressText(page, ".pk-menu [role=menuitem]", "กลับไปหน้าตาเดิม");
    await page.waitForSelector("aside[data-classic-frame]");
    assert.equal(await mounts(page), 1, "going back does not remount the page either");
    await page.focus('aside button[aria-label="บัญชีผู้ใช้"]');
    await page.keyboard.press("Enter");
    await page.waitForSelector('[role="menu"]');
    await pressText(page, "[role=menuitem]", "ใช้หน้าตาใหม่");
    await poster(page);
    assert.equal(await mounts(page), 1);
    await close();
    ok("next visit, admin, profile menu by keyboard, going back and returning");
  }
  {
    const { page, close } = await open("/dashboard", { remembered: true, me: { ...team, newLookAvailable: false } });
    await page.waitForSelector("aside[data-classic-frame]", { visible: true });
    await page.waitForFunction(() => !document.querySelector(".pk"));
    assert.equal(await page.evaluate(() => localStorage.getItem("studio-look-available")), null);
    await close();
    ok("switched off: the remembered look is dropped");
  }

  {
    const { page, close } = await open("/brands", { width: 390, height: 844, remembered: true });
    await poster(page);
    await page.waitForFunction(() => {
      const here = document.querySelector(".pk-strip [aria-current]")?.getBoundingClientRect();
      return here && here.left >= 0 && here.right <= innerWidth;
    }, { timeout: 3_000 });
    await close();
    ok("phone: the present page is in view in the sideways row");
  }

  const sizes: Array<[number, number]> = [[1440, 900], [1280, 720], [1024, 768], [900, 700], [761, 700], [760, 900], [430, 656], [390, 844], [360, 640], [320, 568]];
  await Promise.all(sizes.map(async ([width, height]) => {
    const { page, close } = await open("/styles", { width, height, remembered: true });
    await poster(page);
    await page.waitForFunction(() => document.querySelectorAll(".pk-strip a").length === 4 && document.querySelector(".pk-dot"));
    await page.evaluate(() => document.fonts.ready);
    const seen = await page.evaluate(() => {
      const box = (node: Element) => { const r = node.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
      const main = document.querySelector("main")!;
      main.scrollTop = main.scrollHeight;
      return {
        page: document.documentElement.scrollWidth,
        logo: box(document.querySelector(".pk-logo")!),
        nav: box(document.querySelector(".pk-nav")!),
        items: [...document.querySelectorAll(".pk-nav a, .pk-me, .pk-bell button")].map((node) => ({ text: node.textContent, ...box(node) })),
        strip: [...document.querySelectorAll(".pk-strip a")].map(box),
        last: box(document.getElementById("last")!),
        text: [...document.querySelectorAll(".pk-nav a, .pk-strip a")].map((node) => parseFloat(getComputedStyle(node).fontSize)),
      };
    });
    const at = `${width}x${height}`;
    assert.ok(seen.page <= width, `${at}: the page scrolls sideways (${seen.page})`);
    for (const item of seen.items) {
      assert.ok(item.l >= -0.5 && item.r <= width + 0.5, `${at}: ${item.text} is cut off (${item.l} to ${item.r})`);
      assert.ok(item.h >= 43.5 && item.w >= 43.5, `${at}: ${item.text} is only ${item.w} x ${item.h}`);
      const overlaps = item.t < seen.logo.b && item.b > seen.logo.t && item.l < seen.logo.r;
      assert.ok(!overlaps, `${at}: ${item.text} covers the logo`);
    }
    const inOrder = [...seen.items].sort((a, b) => a.t - b.t || a.l - b.l);
    inOrder.slice(1).forEach((item, i) => {
      if (Math.abs(item.t - inOrder[i].t) < 4) assert.ok(item.l >= inOrder[i].r - 1, `${at}: ${inOrder[i].text} and ${item.text} overlap`);
    });
    for (const item of seen.strip) assert.ok(item.h >= 43.5, `${at}: a page link is only ${item.h} high`);
    assert.ok(Math.min(...seen.text) >= (width < 390 ? 14 : 15.9), `${at}: text ${Math.min(...seen.text)}`);
    const floor = width <= 760 ? seen.nav.t : height;
    assert.ok(seen.last.b <= floor + 0.5, `${at}: the last line hides under the bottom bar (${seen.last.b} > ${floor})`);
    assert.deepEqual(await bottomRoom(page), width <= 760 ? [64, 64] : [24, 0], `${at}: room for the phone bar`);
    if (shots) {
      await page.evaluate(() => { document.querySelector("main")!.scrollTop = 0; });
      await page.screenshot({ path: path.join(shots, `look-${width}x${height}.png`) as `${string}.png` });
      await page.click(".pk-me");
      await page.waitForSelector(".pk-menu");
      await page.screenshot({ path: path.join(shots, `look-${width}x${height}-menu.png`) as `${string}.png` });
    }
    await close();
    ok(`fits ${at}`);
  }));
  }

  // ── What the menu says about clips ─────────────────────────────────────────────────────────────────

  /** The clock of these pages runs ten times as fast, for timers and for the time of day. */
  const FAST = 10;
  const BASE_TITLE = "HERO AI Creator Studio";
  const clip = (serial: number, title = `คลิปที่ ${serial}`): Clip => ({ jobId: `job-${serial}`, projectId: `project-${serial}`, title, at: new Date(Date.now() - 60_000 + serial).toISOString() });
  const LONG = "ทำไมคนรุ่นใหม่ถึงเลิกกินกาแฟตอนเช้าแล้วหันมาดื่มน้ำเปล่ากันทั้งเมืองในปีนี้";
  let worldSerial = 0;
  const visit = async (pathname: string, options: Partial<World> & { width?: number; height?: number; newLook?: boolean; still?: boolean } = {}) => {
    const { width = 1440, height = 900, newLook = true, still = false, ...given } = options;
    const id = String(worldSerial += 1);
    const world: World = { me: { ...team, newLookAvailable: newLook }, making: [], ready: [], failed: [], status: 200, asked: [], opened: [], slow: 0, silent: false, runOut: false, ...given };
    worlds.set(id, world);
    const context = await browser.createBrowserContext();
    // Not a header: it would go out with the fonts as well, and their server refuses that.
    await context.setCookie({ name: "case", value: id, domain: "127.0.0.1", path: "/" });
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    await page.setViewport({ width, height });
    if (still) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.evaluateOnNewDocument((fast, remembered, title) => {
      const page = globalThis as unknown as Record<string, unknown>;
      page.__name = (fn: unknown) => fn;
      const [later, now, start] = [window.setTimeout.bind(window), Date.now.bind(Date), Date.now()];
      window.setTimeout = ((task: () => void, ms = 0, ...more: unknown[]) => later(task, ms / fast, ...more)) as typeof window.setTimeout;
      Date.now = () => start + (now() - start) * fast;
      let inView = true;
      Object.defineProperty(document, "visibilityState", { get: () => inView ? "visible" : "hidden" });
      page.__look = (next: boolean) => { inView = next; document.dispatchEvent(new Event("visibilitychange")); };
      if (remembered) localStorage.setItem("studio-look-available", "1");
      // What a screen reader is told, and where the focus went.
      const [said, focused] = [[] as string[], [] as string[]];
      Object.assign(page, { __said: said, __focused: focused });
      document.addEventListener("focusin", (event) => focused.push((event.target as HTMLElement).outerHTML.slice(0, 80)));
      document.addEventListener("DOMContentLoaded", () => {
        document.title = title;
        let last = "";
        new MutationObserver(() => {
          const words = document.querySelector(".pk-top [role=status]")?.textContent ?? "";
          if (words !== last && words) said.push(words);
          last = words;
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
      });
    }, FAST, newLook, BASE_TITLE);
    await page.goto(base + pathname, { waitUntil: "load" });
    if (newLook) await poster(page);
    const answered = (count = 1) => until(() => world.asked.length >= count, `question ${count}`);
    const close = async () => {
      assert.deepEqual(problems, []);
      assert.deepEqual(await hydrationProblems(page), []);
      await context.close();
    };
    return { page, world, answered, close };
  };
  const until = async (holds: () => boolean, what: string) => {
    for (let round = 0; round < 1_200; round += 1) {
      if (holds()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`waited in vain for ${what}`);
  };
  /** So many seconds on the clock of the page. */
  const pass = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000 / FAST));
  const slipOf = (page: Page) => page.evaluate(() => {
    const node = document.querySelector<HTMLElement>(".pk-slip");
    return node && { kind: node.dataset.kind, says: node.querySelector("b")!.textContent, name: node.querySelector("p span")?.textContent ?? null, button: node.querySelector("a")!.textContent, href: node.querySelector("a")!.getAttribute("href") };
  });
  const slip = (page: Page) => page.waitForSelector(".pk-slip", { timeout: 5_000 });
  const noSlip = (page: Page) => page.waitForFunction(() => !document.querySelector(".pk-slip"), { timeout: 5_000 });
  const lamp = (page: Page) => page.waitForSelector(".pk-rec", { timeout: 5_000 });
  const title = (page: Page, wanted: string) => page.waitForFunction((words) => document.title === words, { timeout: 5_000 }, wanted);
  const told = (page: Page) => page.evaluate(() => (window as unknown as { __said: string[] }).__said);
  const sent = (page: Page) => page.evaluate(() => (window as unknown as { __events?: unknown[] }).__events ?? []);
  const look = (page: Page, inView: boolean) => page.evaluate((next) => (window as unknown as { __look: (next: boolean) => void }).__look(next), inView);
  const started = (page: Page) => page.evaluate(() => (window as unknown as { __clips: { clipStarted: () => void } }).__clips.clipStarted());
  const picture = async (page: Page, name: string) => {
    if (!shots) return;
    await page.evaluate(() => Promise.all(document.getAnimations().map((one) => one.effect?.getTiming().iterations === Infinity ? null : one.finished.catch(() => null))));
    await page.screenshot({ path: path.join(shots, `${name}.png`) as `${string}.png` });
  };

  const clipChecks: Record<string, () => Promise<void>> = {
    "clips, the old look: nothing is asked and nothing is shown": async () => {
      const { page, world, close } = await visit("/dashboard", { newLook: false, making: [clip(1)], ready: [clip(2)] });
      await page.waitForSelector("aside[data-classic-frame]", { visible: true });
      await pass(20);
      await go(page, "/styles");
      await started(page);
      await pass(20);
      assert.deepEqual(world.asked, []);
      assert.deepEqual([await slipOf(page), await page.$(".pk-rec"), await page.title()], [null, null, BASE_TITLE]);
      await close();
    },
    "clips, nothing is being made: asked once for a page load, not again on other pages or later": async () => {
      const { page, world, answered, close } = await visit("/dashboard");
      await answered();
      for (const href of ["/styles", "/brands", "/dashboard"]) {
        await go(page, href);
        await pass(16);
      }
      await look(page, false);
      await look(page, true);
      await pass(16);
      assert.equal(world.asked.length, 1);
      assert.deepEqual([await page.$(".pk-rec"), await page.title()], [null, BASE_TITLE]);
      await page.reload({ waitUntil: "load" });
      await answered(2);
      await close();
    },
    "clips, one is being made: asked every 15 seconds, and only while the tab is in view": async () => {
      const { page, world, answered, close } = await visit("/dashboard", { making: [clip(1)] });
      await lamp(page);
      await title(page, `กำลังทำคลิป | ${BASE_TITLE}`);
      assert.equal(await page.$eval('.pk-nav a[href="/videos"]', (node) => node.textContent), "คลิปของฉัน กำลังทำ", "the lamp has a name");
      await answered(2);
      await go(page, "/styles");
      await title(page, `กำลังทำคลิป | ${BASE_TITLE}`);
      await answered(4);
      const gaps = world.asked.slice(1).map((at, index) => (at - world.asked[index]) * FAST);
      assert.ok(gaps.every((gap) => gap >= 14_500), `never sooner than 15 seconds: ${gaps}`);
      await look(page, false);
      await pass(3);
      const before = world.asked.length;
      await pass(50);
      assert.equal(world.asked.length, before, "nobody looks: nothing is asked");
      await look(page, true);
      await answered(before + 1);
      // It is finished on the way.
      world.making = [];
      world.ready = [clip(1)];
      await slip(page);
      assert.equal(await page.$(".pk-rec"), null, "the lamp is out");
      await title(page, `คลิปเสร็จแล้ว | ${BASE_TITLE}`);
      await close();
    },
    "clips, one starts in this tab: asked at once, on whatever page": async () => {
      const { page, world, answered, close } = await visit("/dashboard");
      await answered();
      await go(page, "/styles");
      world.making = [clip(1)];
      await started(page);
      await lamp(page);
      assert.equal(world.asked.length, 2);
      // Started while the menu is away: it is asked when the menu comes back.
      await go(page, "/video-editor");
      await page.waitForFunction(() => !document.querySelector(".pk-top"));
      const before = world.asked.length;
      await started(page);
      await pass(20);
      assert.equal(world.asked.length, before);
      await go(page, "/styles");
      await answered(before + 1);
      await close();
    },
    "clips, no answer: tried again after 15 seconds, after three times only once a minute": async () => {
      const { page, world, answered, close } = await visit("/styles", { status: 500 });
      await answered(5);
      const gaps = world.asked.slice(1).map((at, index) => (at - world.asked[index]) * FAST);
      assert.ok(gaps.every((gap, index) => gap >= (index < 2 ? 14_500 : 59_000)), `${gaps}`);
      await look(page, false);
      await pass(3);
      const before = world.asked.length;
      await pass(130);
      assert.equal(world.asked.length, before, "nobody looks: nothing is asked");
      await close();
    },
    "clips, the server is away for longer than three questions: the slip comes without a reload": async () => {
      const { page, world, answered, close } = await visit("/dashboard", { making: [clip(1)] });
      await lamp(page);
      world.status = 502;
      await answered(5);
      assert.ok(await page.$(".pk-rec"), "as far as anyone knows it is still being made");
      [world.status, world.making, world.ready] = [200, [], [clip(1)]];
      await page.waitForSelector(".pk-slip", { timeout: 20_000 });
      assert.equal(await page.$(".pk-rec"), null);
      await title(page, `คลิปเสร็จแล้ว | ${BASE_TITLE}`);
      await close();
    },
    "clips, the browser is back online: asked then, not a minute later": async () => {
      const { page, world, answered, close } = await visit("/dashboard", { making: [clip(1)] });
      await lamp(page);
      world.status = 502;
      await answered(4);
      await pass(16);
      [world.status, world.making, world.ready] = [200, [], [clip(1)]];
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await answered(5);
      assert.ok((world.asked[4] - world.asked[3]) * FAST < 50_000, "sooner than the next slow question");
      await slip(page);
      await close();
    },
    "clips, a question without an end: it ends after 30 seconds and the next one is asked": async () => {
      const { page, world, answered, close } = await visit("/dashboard", { making: [clip(1)] });
      await lamp(page);
      world.silent = true;
      await answered(2);
      [world.silent, world.making, world.ready] = [false, [], [clip(1)]];
      await answered(3);
      const gap = (world.asked[2] - world.asked[1]) * FAST;
      assert.ok(gap >= 44_000, `30 seconds, then the usual 15: ${gap}`);
      await slip(page);
      await close();
    },
    "clips, only 401, 403 and 404 mean that there is nothing to tell": async () => {
      for (const status of [429, 400, 500]) {
        const { page, world, answered, close } = await visit("/dashboard", { making: [clip(1)] });
        await lamp(page);
        world.status = status;
        await answered(3);
        await pass(3);
        assert.ok(await page.$(".pk-rec"), `${status}: the lamp stays on`);
        await close();
      }
      for (const status of [403, 404]) {
        const { page, world, close } = await visit("/dashboard", { making: [clip(1)] });
        await lamp(page);
        world.status = status;
        await page.waitForFunction(() => !document.querySelector(".pk-rec"), { timeout: 5_000 });
        const before = world.asked.length;
        await pass(40);
        assert.equal(world.asked.length, before, `${status}: not asked again`);
        await close();
      }
    },
    "clips, somebody else signs in while the page stays: nothing of the last account, not for one frame": async () => {
      const tell = (clip: object) => (window as unknown as { __tellStarted: (clip: object) => void }).__tellStarted(clip);
      const [hers, his] = ["ความลับของคนแรก", "คลิปของคนที่สอง"];
      type Way = { away: number | null; note: string };
      for (const { away, note } of [{ away: 2, note: "back after 2 s" }, { away: 20, note: "back after 20 s" }, { away: null, note: "the menu never went away" }] as Way[]) {
        const { page, world, answered, close } = await visit("/styles", { ready: [clip(1, hers)], making: [clip(2, hers)] });
        await slip(page);
        await lamp(page);
        await page.evaluate(tell, { jobId: "job-8", projectId: "project-8", notices: [] });
        await page.waitForSelector("[data-sonner-toast]");
        // Her next question is still on its way when he comes.
        await answered(2);
        world.slow = 1_500;
        await answered(3);
        if (away !== null) {
          await go(page, "/video-editor");
          await page.waitForFunction(() => !document.querySelector(".pk-top"));
          await pass(away);
        }
        const before = world.asked.length;
        [world.making, world.ready, world.slow] = [[], [], 400];
        await page.evaluate((title, menuStays) => {
          const seen: string[] = [];
          const told = /^(คลิปเสร็จแล้ว|กำลังทำคลิป)/;
          const look = (part: Element) => {
            if (part.outerHTML.includes(title)) seen.push("the title of her clip");
            if (part.matches(".pk-rec") || part.querySelector(".pk-rec")) seen.push("the lamp");
            if (part.matches(".pk-slip") || part.querySelector(".pk-slip")) seen.push("a slip");
          };
          const read = (changes: MutationRecord[]) => {
            look(document.body);
            if (told.test(document.title)) seen.push("words in the tab");
            // Also what was put there and is gone again by now.
            for (const node of changes.flatMap((change) => [...change.addedNodes, ...change.removedNodes])) {
              if (node instanceof Element) look(node);
              if (node.parentNode === document.querySelector("title") && told.test(node.textContent ?? "")) seen.push("words in the tab");
            }
          };
          Object.assign(window, { __seen: seen });
          (window as unknown as { __signIn: (id: string) => void }).__signIn("user-2");
          const watch = () => new MutationObserver(read).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
          if (!menuStays) return watch();
          // From the first frame he sees.
          requestAnimationFrame(() => { read([]); watch(); });
        }, hers, away === null);
        if (away !== null) await go(page, "/styles");
        await answered(before + 1);
        assert.ok((Date.now() - world.asked[before]) * FAST < 15_000, note);
        // Longer than her answer needed.
        await pass(20);
        assert.deepEqual([...new Set(await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen))], [], note);
        assert.equal(world.asked.length, before + 1, `${note}: nothing is being made for him`);
        assert.equal(await page.$("[data-sonner-toast]"), null, `${note}: no toast of her clip`);
        // What this tab knew of her clips is forgotten too.
        await page.evaluate(tell, { jobId: "job-8", projectId: "project-8", notices: [] });
        await page.waitForSelector("[data-sonner-toast]");
        // His own news does come.
        [world.slow, world.ready] = [0, [clip(3, his)]];
        await started(page);
        await slip(page);
        assert.equal((await slipOf(page))?.name, his);
        // Nobody: nothing.
        await page.evaluate(() => (window as unknown as { __signIn: (id: null) => void }).__signIn(null));
        await noSlip(page);
        assert.equal(await page.title(), BASE_TITLE);
        await close();
      }
    },
    "clips, the session ended and somebody signs in again: a sign-in that runs out is renewed as before": async () => {
      const { page, world, close } = await visit("/styles", { making: [clip(1)] });
      await lamp(page);
      world.runOut = true;
      await page.waitForFunction(() => !document.querySelector(".pk-rec"), { timeout: 5_000 });
      world.ready = [clip(2)];
      await page.evaluate(() => {
        const tab = window as unknown as { __token: string; __signIn: (id: string) => void };
        tab.__token = "fresh";
        tab.__signIn("user-2");
      });
      await slip(page);
      await close();
    },
    "clips, signing out in the menu: no toast of a clip stays on the sign-in page": async () => {
      const { page, close } = await visit("/styles");
      await page.evaluate(() => (window as unknown as { __tellStarted: (clip: object) => void }).__tellStarted({ jobId: "job-8", projectId: "project-8", notices: [] }));
      await page.waitForSelector("[data-sonner-toast]");
      await page.focus(".pk-me");
      await page.keyboard.press("Enter");
      await page.waitForSelector(".pk-menu");
      await pressText(page, ".pk-menu [role=menuitem]", "ออกจากระบบ");
      await page.waitForFunction(() => (window as unknown as { __signedOut?: boolean }).__signedOut && !document.querySelector("[data-sonner-toast]"), { timeout: 5_000 });
      await close();
    },
    "slip, a very long title: whole letters of its beginning are read aloud": async () => {
      const { page, close } = await visit("/styles", { ready: [clip(1, "ที่นี่".repeat(500))] });
      await slip(page);
      await page.waitForFunction(() => (window as unknown as { __said: string[] }).__said.length > 0);
      // Two letters with their marks, then one more: 80 letters of it.
      const [said] = await told(page);
      const letters = [...new Intl.Segmenter("th").segment("ที่นี่".repeat(500))].slice(0, 80).map(({ segment }) => segment).join("");
      assert.equal(said, `คลิปเสร็จแล้ว ${letters}`);
      assert.ok(said.length > 100, "marks are not counted");
      await close();
    },
    "slip, a clip is finished: says so once, opens the clip and does not come back": async () => {
      const { page, world, close } = await visit("/styles", { ready: [clip(1, LONG)] });
      await slip(page);
      assert.deepEqual(await slipOf(page), { kind: "ready", says: "คลิปเสร็จแล้ว", name: LONG, button: "ดูคลิป", href: "/video-editor?projectId=project-1" });
      await go(page, "/brands");
      await pass(5);
      assert.deepEqual(await told(page), [`คลิปเสร็จแล้ว ${LONG}`], "read aloud once");
      assert.deepEqual(await page.evaluate(() => (window as unknown as { __focused: string[] }).__focused), [], "the focus stays where it was");
      await page.click(".pk-slip a");
      await until(() => world.opened.length > 0, "the clip counts as opened");
      assert.equal(await page.evaluate(() => location.pathname + location.search), "/video-editor?projectId=project-1");
      assert.deepEqual(world.opened, ['project-1 {"touchLastOpened":true}']);
      assert.deepEqual((await sent(page) as [string][]).filter(([name]) => name.startsWith("clip_")), [["clip_slip_pressed", { kind: "ready" }]]);
      assert.ok(!JSON.stringify(await sent(page)).includes(LONG.slice(0, 12)), "the name of a clip is in no event");
      assert.equal(await page.title(), BASE_TITLE, "the title is the old one again");
      // The server has not heard of it yet: this browser knows.
      world.ready = [clip(1, LONG)];
      await go(page, "/styles");
      await pass(20);
      assert.equal(await slipOf(page), null);
      await page.reload({ waitUntil: "load" });
      await until(() => world.asked.length >= 3, "the question after a new page load");
      await pass(5);
      assert.equal(await slipOf(page), null);
      await close();
    },
    "slip, closed: it does not come back, and the focus goes on in the menu": async () => {
      const { page, world, close } = await visit("/styles", { ready: [clip(1)] });
      await slip(page);
      await page.focus(".pk-slip-x");
      await page.keyboard.press("Enter");
      await noSlip(page);
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("href")), "/videos");
      assert.deepEqual(world.opened, [], "closed is not opened");
      await go(page, "/brands");
      await page.reload({ waitUntil: "load" });
      await until(() => world.asked.length >= 2, "the question after a new page load");
      await pass(5);
      assert.equal(await slipOf(page), null);
      assert.deepEqual((await sent(page) as [string][]).filter(([name]) => name.startsWith("clip_")), []);
      await close();
    },
    "slip, a clip failed: leads to its page": async () => {
      const { page, world, close } = await visit("/styles", { failed: [clip(3, "<b>ชื่อ</b>")] });
      await slip(page);
      assert.deepEqual(await slipOf(page), { kind: "failed", says: "คลิปทำไม่สำเร็จ", name: "<b>ชื่อ</b>", button: "ดูว่าเกิดอะไร", href: "/making/job-3" });
      assert.equal(await page.title(), BASE_TITLE, "the title speaks of clips that are made or finished only");
      await page.click(".pk-slip a");
      await noSlip(page);
      assert.equal(await page.evaluate(() => location.pathname), "/making/job-3");
      assert.deepEqual((await sent(page) as [string][]).filter(([name]) => name.startsWith("clip_")), [["clip_slip_pressed", { kind: "failed" }]]);
      assert.deepEqual(world.opened, []);
      await close();
    },
    "slip, seen for two seconds: not again at the next visit, but it stays on this one": async () => {
      const { page, world, close } = await visit("/styles", { ready: [clip(1)] });
      await slip(page);
      await pass(3);
      await go(page, "/brands");
      await pass(3);
      assert.ok(await slipOf(page), "another page of this visit");
      await page.reload({ waitUntil: "load" });
      await until(() => world.asked.length >= 2, "the question after a new page load");
      await pass(5);
      assert.equal(await slipOf(page), null);
      await title(page, BASE_TITLE);
      await close();
      const unseen = await visit("/styles");
      await look(unseen.page, false);
      unseen.world.ready = [clip(1)];
      await started(unseen.page);
      await slip(unseen.page);
      await pass(10);
      await unseen.page.reload({ waitUntil: "load" });
      await slip(unseen.page);
      await unseen.close();
    },
    "slip, opened on another device: it goes away by itself": async () => {
      const { page, world, close } = await visit("/styles", { ready: [clip(1)] });
      await slip(page);
      await look(page, false);
      world.ready = [];
      await pass(20);
      await look(page, true);
      await noSlip(page);
      await title(page, BASE_TITLE);
      assert.equal(world.asked.length, 2);
      await close();
    },
    "slip, the clip whose own page is open: not there, but on the page after it": async () => {
      const { page, answered, close } = await visit("/making/job-1", { making: [clip(0)], ready: [clip(1)], width: 390, height: 844 });
      await answered();
      await lamp(page);
      await pass(5);
      assert.deepEqual([await slipOf(page), await page.title()], [null, BASE_TITLE], "that page says it itself");
      await go(page, "/styles");
      await slip(page);
      await title(page, `คลิปเสร็จแล้ว | ${BASE_TITLE}`);
      await go(page, "/dashboard");
      await picture(page, "clips-390-on-red");
      await page.setViewport({ width: 1440, height: 900 });
      await picture(page, "clips-1440-on-red");
      await go(page, "/making/job-1");
      await noSlip(page);
      await title(page, BASE_TITLE);
      await close();
    },
    "slip, more than one piece of news: the newest one, and an older finished clip never comes up behind it": async () => {
      const { page, world, close } = await visit("/styles", { making: [clip(3)], ready: [clip(1)] });
      const named = async (name: string) => {
        await page.waitForFunction((words) => document.querySelector(".pk-slip p span")?.textContent === words, { timeout: 5_000 }, name);
        assert.equal((await page.$$(".pk-slip")).length, 1);
      };
      await named("คลิปที่ 1");
      await title(page, `กำลังทำคลิป | ${BASE_TITLE}`);
      world.ready = [clip(5), clip(2), clip(1)];
      world.failed = [clip(4)];
      await until(() => world.asked.length >= 3, "the next answers");
      await named("คลิปที่ 5");
      await title(page, `คลิปเสร็จแล้ว | ${BASE_TITLE}`);
      // A failure stands nowhere else.
      await page.click(".pk-slip-x");
      await named("คลิปที่ 4");
      await page.click(".pk-slip-x");
      await noSlip(page);
      await title(page, `กำลังทำคลิป | ${BASE_TITLE}`);
      await page.reload({ waitUntil: "load" });
      await lamp(page);
      await pass(5);
      assert.equal(await slipOf(page), null, "nor at the next visit");
      await close();
    },
    "slip, what the browser remembers does not grow": async () => {
      const { page, close } = await visit("/styles");
      const kept = await page.evaluate(() => {
        const { rememberClipOpened, rememberClipTold } = (window as unknown as { __clips: Record<string, (id: string) => void> }).__clips;
        for (let at = 0; at < 60; at += 1) { rememberClipOpened(`a-${at}`); rememberClipTold(`b-${at}`); }
        return ["studio-opened-clips", "studio-told-clips"].map((key) => JSON.parse(localStorage.getItem(key)!) as string[]);
      });
      assert.deepEqual(kept.map((list) => [list.length, list[0]]), [[20, "a-59"], [20, "b-59"]]);
      await close();
    },
    "lamp and slip: they stand still for a person who asked for that": async () => {
      const { page, close } = await visit("/styles", { making: [clip(1)], ready: [clip(2)], still: true });
      await Promise.all([lamp(page), slip(page)]);
      assert.deepEqual(await page.evaluate(() => [".pk-rec i", ".pk-slip"].map((one) => getComputedStyle(document.querySelector(one)!).animationName)), ["none", "none"]);
      await close();
    },
  };
  for (const [width, height] of [[1440, 900], [1024, 768], [761, 700], [760, 900], [390, 844], [360, 640], [320, 568]]) {
    clipChecks[`lamp and slip fit ${width}x${height}, also with a toast`] = async () => {
      const at = `${width}x${height}`;
      const { page, world, answered, close } = await visit("/styles", { width, height, making: [clip(1)] });
      await lamp(page);
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => [...document.fonts].some((face) => face.family.includes("Anuphan") && face.status === "loaded")), `${at}: the font of the page is not there, nothing can be measured`);
      const seen = await page.evaluate(() => {
        const box = (node: Element) => { const r = node.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
        const words = [...document.querySelectorAll(".pk-nav a > span, .pk-nav a > .pk-ic")].filter((node) => node.getClientRects().length).map(box);
        return { lamp: box(document.querySelector(".pk-rec i")!), own: box(document.querySelector('.pk-nav a[href="/videos"]')!), words, items: [...document.querySelectorAll(".pk-nav a, .pk-logo, .pk-me")].map(box), page: document.documentElement.scrollWidth };
      });
      assert.ok(seen.page <= width, `${at}: the page scrolls sideways`);
      const cross = (a: typeof seen.lamp, b: typeof seen.lamp) => a.l < b.r - 0.5 && a.r > b.l + 0.5 && a.t < b.b - 0.5 && a.b > b.t + 0.5;
      assert.ok(seen.lamp.l >= seen.own.l && seen.lamp.r <= seen.own.r && seen.lamp.t >= seen.own.t - 1 && seen.lamp.b <= seen.own.b, `${at}: the lamp stands in its own link`);
      const covered = seen.words.filter((word) => cross(word, seen.lamp));
      // On a phone it sits on the corner of the icon, as designed: never on the words.
      assert.ok(covered.every((word) => width <= 760 && word.b - word.t < 22.5), `${at}: the lamp covers words of the menu`);
      seen.items.forEach((item, index) => seen.items.slice(index + 1).forEach((other) => assert.ok(!cross(item, other), `${at}: the menu runs into itself`)));
      await picture(page, `clips-${width}-lamp`);

      const measure = () => page.evaluate(() => {
        const box = (node: Element) => { const r = node.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
        const node = document.querySelector(".pk-slip")!;
        const hidden = [...document.querySelectorAll<HTMLElement>("button, a")].filter((one) => {
          const r = one.getBoundingClientRect();
          const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
          if (!r.width || node.contains(one) || x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
          const top = document.elementFromPoint(x, y);
          return Boolean(top && node.contains(top));
        }).map((one) => one.textContent || one.getAttribute("aria-label"));
        const toast = document.querySelector("[data-sonner-toast]");
        return {
          slip: box(node), targets: [...node.querySelectorAll("a, button")].map(box), hidden, toast: toast && box(toast), page: document.documentElement.scrollWidth,
          text: Math.min(...[...node.querySelectorAll("b, span, a")].map((one) => parseFloat(getComputedStyle(one).fontSize))),
          words: box(node.querySelector("b")!), name: box(node.querySelector("p span")!),
        };
      });
      const still = () => page.evaluate(() => Promise.all([document.fonts.ready, ...document.getAnimations().map((one) => one.effect?.getTiming().iterations === Infinity ? null : one.finished.catch(() => null))]).then(() => {}));
      for (const kind of ["ready", "failed"] as const) {
        world.making = [];
        world.ready = world.failed = [];
        world[kind] = [clip(kind === "ready" ? 2 : 3, LONG)];
        const count = world.asked.length;
        await started(page);
        await answered(count + 1);
        await page.waitForSelector(`.pk-slip[data-kind="${kind}"]`, { timeout: 5_000 });
        await still();
        const one = await measure();
        assert.ok(one.slip.l >= 2.5 && one.slip.r <= width - 2.5 && one.page <= width, `${at} ${kind}: inside the window (${JSON.stringify(one.slip)})`);
        for (const target of one.targets) assert.ok(target.b - target.t >= 43.5 && target.r - target.l >= 43.5 && target.r <= one.slip.r + 0.5, `${at} ${kind}: a button is too small`);
        assert.ok(one.text >= 15.9, `${at}: text ${one.text}`);
        assert.ok((one.words.b - one.words.t < 34 || width < 360) && one.name.r <= one.targets[0].l, `${at} ${kind}: the words stay on their line`);
        if (width <= 760) assert.deepEqual(one.hidden, [], `${at} ${kind}: it covers a button`);
        await picture(page, `clips-${width}-${kind}`);
        await page.click(".pk-slip-x");
        await noSlip(page);
      }
      // Another clip starts at the same moment: both can be read and pressed.
      world.failed = [];
      world.ready = [clip(5, LONG)];
      await page.evaluate(() => (window as unknown as { __tellStarted: (clip: object) => void }).__tellStarted({ jobId: "job-8", projectId: "project-8", notices: [] }));
      await page.waitForSelector("[data-sonner-toast]");
      const count = world.asked.length;
      await started(page);
      await answered(count + 1);
      await slip(page);
      await pass(8);
      await still();
      const both = await measure();
      assert.ok(both.toast && !cross(both.slip, both.toast), `${at}: the slip and the toast overlap (${JSON.stringify([both.slip, both.toast])})`);
      if (width <= 760) assert.deepEqual(both.hidden, [], `${at}: with a toast it covers a button`);
      await picture(page, `clips-${width}-toast`);
      // The clip of the toast is finished itself: "it has started" is old news.
      world.ready = [clip(8)];
      await page.click(".pk-slip-x");
      await started(page);
      await page.waitForFunction(() => document.querySelector(".pk-slip p span")?.textContent === "คลิปที่ 8", { timeout: 5_000 });
      await page.waitForFunction(() => !document.querySelector("[data-sonner-toast]"), { timeout: 5_000 });
      await close();
    };
  }
  const waiting = Object.entries(clipChecks).filter(([name]) => !only || only.test(name));
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [name, check] = next;
      await check().then(() => ok(name), (error: unknown) => { failure ??= new Error("checks of the clips failed"); console.error(`FAIL  ${name}`, error); });
    }
  }));
  // Every event of every check above: names, values, and nobody's words.
  counted.check(only ? [] : ["clip_slip_pressed"]);
  passed += 1;
} catch (error) {
  failure = error;
}
// browser.close() can hang on Windows; the result is already known.
await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 3_000))]);
server.close();
if (failure) { console.error(failure); process.exit(1); }
console.log(`verify-studio-look-browser: PASS (${passed} checks)`);
process.exit(0);
