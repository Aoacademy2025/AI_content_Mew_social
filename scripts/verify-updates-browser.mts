/**
 * The updates page in a real browser, both looks, from fixed answers: every state, the same requests as before, and
 * the rules of the new look (letters, targets, contrast, nothing sideways) at every window size.
 * Run: npm run verify:updates-browser   (UPDATES_SHOTS=<dir> also saves pictures of the states)
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import puppeteer, { type Page } from "puppeteer";
import { lookProblems } from "./look-page-checks.mts";
import { bundleStudio, hydrationProblems, serverHtml, studioHtml } from "./studio-browser-harness.mts";

const shots = process.env.UPDATES_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const { appJs, appCss } = await bundleStudio(`
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
import UpdatesPage from "./src/app/(dashboard)/updates/page";
const tree = <DashboardLayout><UpdatesPage /></DashboardLayout>;`);

const day = (n: number) => new Date(Date.UTC(2026, 11, n)).toISOString();
const update = (id: number, more: object = {}) => ({
  id: `update-${id}`, version: `v1.${40 - id}.0`, title: `เรื่องที่ ${id} ทำคลิปได้เร็วขึ้น`, summary: "คลิปหนึ่งนาทีเสร็จเร็วกว่าเดิม และเปิดดูได้ทันทีที่เสร็จ",
  body: null, category: "IMPROVEMENT", isPinned: false, targetPath: null, ctaLabel: null, ctaHref: null, imageUrl: null,
  publishedAt: day(24 - id), readAt: day(24), unread: false, ...more,
});
const LIST = [
  update(1, { category: "FEATURE", isPinned: true, title: "แก้ภาพในคลิปได้ทีละช่วง", body: "เปิดคลิปที่เสร็จแล้ว กดแก้ไข\nเลือกช่วงที่อยากเปลี่ยน แล้วเลือกภาพใหม่", ctaHref: "/videos", ctaLabel: "ไปที่คลิปของฉัน", unread: true, readAt: null }),
  update(2, { imageUrl: "/create/coffee-comic/big.jpg", targetPath: "/styles" }),
  update(3, { category: "FIX", title: "ดาวน์โหลดบน iPhone แล้วเปิดไม่ได้", unread: true, readAt: null }),
  update(4, { category: "KNOWN_ISSUE", title: `ชื่อเรื่องที่ยาวมาก ${"https://example.test/".padEnd(80, "a")}` }),
  update(5, { category: "PATCH" }), update(6, { category: "IN_PROGRESS" }), update(7), update(8),
];
type World = { look: boolean; status: number; error?: string; updates: ReturnType<typeof update>[]; hold: boolean; asked: string[]; read: boolean };
const worlds = new Map<string, World>();
let ssr = "";
const server = createServer((req, res) => {
  const { pathname, search } = new URL(req.url ?? "/", "http://x");
  const send = (type: string, body: string | Buffer, status = 200) => { res.writeHead(status, { "Content-Type": type }); res.end(body); };
  const world = worlds.get(/case=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
  if (pathname === "/app.js") return send("text/javascript", appJs);
  if (pathname === "/app.css") return send("text/css", appCss);
  if (pathname.startsWith("/create/") || pathname.startsWith("/brand/")) return send(pathname.endsWith("svg") ? "image/svg+xml" : "image/jpeg", readFileSync(`public${pathname}`));
  if (pathname === "/api/user/me") return send("application/json", JSON.stringify({ role: "USER", plan: "PRO", effectivePlan: "PRO", minuteQuota: true, minutesLimit: 80, minutesUsed: 8, newLookAvailable: world?.look }));
  if (pathname === "/api/updates" && world) {
    let body = "";
    req.on("data", (part) => { body += part; });
    req.on("end", () => {
      world.asked.push(`${req.method} ${search} ${body}`.replace(/ +/g, " ").trim());
      if (req.method === "PATCH") { world.read = true; return send("application/json", "{}"); }
      const unreadCount = world.read ? 0 : world.updates.filter((one) => one.unread).length;
      if (search) return send("application/json", JSON.stringify({ currentVersion: "v1.39.0", unreadCount, unreadStyleDropCount: 0, attentionUpdate: null }));
      if (world.hold) return;
      if (world.status !== 200) return send("application/json", JSON.stringify({ error: world.error }), world.status);
      send("application/json", JSON.stringify({ currentVersion: "v1.39.0", unreadCount, total: world.updates.length, updates: world.updates }));
    });
    return;
  }
  if (pathname === "/api/notifications") return send("application/json", "[]");
  if (pathname.startsWith("/api/")) return send("application/json", "{}");
  return send("text/html;charset=utf-8", studioHtml(pathname === "/updates" ? ssr : ""));
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
let passed = 0;
const ok = (name: string) => { passed += 1; console.log(`  ok  ${name}`); };

const visit = async (given: Partial<World> = {}, size: readonly [number, number] = [1440, 900], still = false) => {
  const world: World = { look: true, status: 200, updates: LIST, hold: false, asked: [], read: false, ...given };
  const id = String(worlds.size + 1);
  worlds.set(id, world);
  const context = await browser.createBrowserContext();
  await context.setCookie({ name: "case", value: id, domain: "127.0.0.1", path: "/" });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  await page.setViewport({ width: size[0], height: size[1] });
  if (still) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  if (world.look) await page.evaluateOnNewDocument(() => localStorage.setItem("studio-look-available", "1"));
  await page.goto(`${base}/updates`, { waitUntil: "load" });
  if (world.look) await page.waitForSelector(".up", { timeout: 10_000 });
  const close = async () => {
    assert.deepEqual(problems, [], "no page error");
    assert.deepEqual(await hydrationProblems(page), [], "React had to repair the server HTML");
    await context.close();
  };
  return { page, world, close };
};
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(shots, `updates-${name}.png`) as `${string}.png` });
};
const says = (page: Page, words: string) => page.waitForFunction((w) => document.querySelector("main")?.innerText.includes(w), { timeout: 5_000 }, words);
const titles = (page: Page) => page.$$eval(".up-one h2", (nodes) => nodes.map((node) => node.textContent));
const press = (page: Page, words: string) => page.evaluate((w) => {
  const node = [...document.querySelectorAll<HTMLElement>(".up button, .up a")].find((one) => one.textContent?.includes(w));
  if (!node) throw new Error(`nothing says ${w}`);
  node.click();
}, words);

const checks: Record<string, () => Promise<void>> = {
  "the old look: the same page, one question, one answer that all is read": async () => {
    const { page, world, close } = await visit({ look: false });
    await says(page, "แก้ภาพในคลิปได้ทีละช่วง");
    for (const words of ["Current version", "v1.39.0", "สำคัญ", "แก้บัค", "Known issue", "ไปที่คลิปของฉัน", "ไปใช้งาน"]) await says(page, words);
    assert.equal(await page.$(".pk"), null, "nothing of the new look");
    await page.waitForFunction(() => performance.getEntriesByType("resource").filter((one) => one.name.endsWith("/api/updates")).length >= 2);
    assert.deepEqual(world.asked.filter((line) => !line.includes("summary")), ["GET", 'PATCH {"all":true}']);
    await close();
  },
  "the new look: everything the old page says, the same requests, and the menu counts again": async () => {
    const { page, world, close } = await visit();
    await says(page, "แก้ภาพในคลิปได้ทีละช่วง");
    const text = await page.$eval(".up", (node) => (node as HTMLElement).innerText);
    for (const words of ["v1.39.0", "23 ธ.ค. 2569", "สำคัญ", "ของใหม่", "ทำให้ดีขึ้น", "แก้ปัญหา", "แก้เล็กน้อย", "กำลังติดตาม", "กำลังแก้", "เลือกช่วงที่อยากเปลี่ยน", "ไปที่คลิปของฉัน", "ไปใช้งาน"]) assert.ok(text.includes(words), words);
    assert.equal((await titles(page)).length, LIST.length);
    assert.deepEqual((await titles(page)).filter((title) => title?.endsWith("ใหม่")).length, 2, "what was not seen before is marked");
    await page.waitForFunction(() => !document.querySelector(".pk-dot"), { timeout: 5_000 });
    assert.deepEqual(world.asked.filter((line) => !line.includes("summary")), ["GET", 'PATCH {"all":true}'], "asked once, although the page starts as the old look");
    assert.deepEqual(await page.$$eval(".up-one a", (nodes) => nodes.map((node) => node.getAttribute("href"))), ["/videos", "/styles"]);
    await close();
  },
  "searching and choosing, by keyboard, with one word about how many": async () => {
    const { page, close } = await visit();
    await page.waitForSelector(".up-one");
    const status = () => page.$eval(".up [role=status]", (node) => node.textContent);
    assert.equal(await status(), "", "nothing is said before something is chosen");
    await page.focus(".up-find input");
    await page.keyboard.type("iphone");
    await page.waitForFunction(() => document.querySelectorAll(".up-one").length === 1);
    assert.equal(await status(), "พบ 1 เรื่อง");
    await page.keyboard.type("zz");
    await says(page, "ไม่พบเรื่องที่ค้นหา");
    assert.deepEqual(await lookProblems(page, ".up"), []);
    await shot(page, "none-1440");
    await press(page, "ดูอัปเดตทั้งหมด");
    await page.waitForFunction((n) => document.querySelectorAll(".up-one").length === n, {}, LIST.length);
    await page.focus(".up-find input");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    assert.deepEqual(await page.evaluate(() => [document.activeElement?.textContent, document.activeElement?.getAttribute("aria-pressed")]), ["ของใหม่ 1", "true"]);
    assert.equal((await titles(page)).length, 1);
    await close();
  },
  "nothing yet": async () => {
    for (const size of [[1440, 900], [390, 844]] as const) {
      const { page, world, close } = await visit({ updates: [] }, size);
      await says(page, "ยังไม่มีเรื่องอัปเดต");
      assert.equal(await page.$(".up-find"), null, "nothing to search in");
      assert.deepEqual(await lookProblems(page, ".up"), []);
      assert.ok(!world.asked.some((line) => line.startsWith("PATCH")));
      await shot(page, `empty-${size[0]}`);
      await close();
    }
  },
  "loading": async () => {
    for (const size of [[1440, 900], [390, 844]] as const) {
      const { page, close } = await visit({ hold: true }, size, true);
      await page.waitForSelector(".up-wait");
      assert.equal(await page.$eval(".up [role=status]", (node) => node.textContent), "กำลังโหลด");
      assert.equal(await page.$eval(".up-wait", (node) => getComputedStyle(node).animationName), "none", "reduced motion");
      assert.deepEqual(await lookProblems(page, ".up"), []);
      await shot(page, `loading-${size[0]}`);
      await close();
    }
  },
  "did not work: said in plain words, and once more works": async () => {
    for (const [size, error] of [[[1440, 900], "internal_error"], [[390, 844], "เซิร์ฟเวอร์ไม่ว่าง ลองใหม่อีกครั้ง"]] as const) {
      const { page, world, close } = await visit({ status: 500, error }, size);
      await says(page, "โหลดอัปเดตไม่ได้");
      const text = await page.$eval(".up", (node) => (node as HTMLElement).innerText);
      assert.equal(text.includes(error), /[ก-๙]/.test(error), "the server's words only when a person can read them");
      assert.deepEqual(await lookProblems(page, ".up"), []);
      await shot(page, `failed-${size[0]}`);
      world.status = 200;
      await press(page, "ลองอีกครั้ง");
      await page.waitForSelector(".up-one");
      await close();
    }
  },
};
for (const [width, height] of [[1440, 900], [1366, 600], [1024, 768], [761, 700], [390, 844], [360, 640]] as const) {
  checks[`fits ${width}x${height}`] = async () => {
    const { page, close } = await visit({}, [width, height]);
    await page.waitForSelector(".up-one");
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>(".up-one img")?.complete !== false);
    assert.deepEqual(await lookProblems(page, ".up"), []);
    await shot(page, `list-${width}`);
    // The last line is above the bar at the bottom of a phone.
    const [last, floor] = await page.evaluate(() => {
      const view = document.querySelector(".up-view")!;
      view.scrollTop = view.scrollHeight;
      const nav = document.querySelector(".pk-nav")!.getBoundingClientRect();
      return [document.querySelector(".up-one:last-child")!.getBoundingClientRect().bottom, innerWidth <= 760 ? nav.top : innerHeight];
    });
    assert.ok(last <= floor + 1, `the last one ends at ${last}, the floor is ${floor}`);
    await shot(page, `end-${width}`);
    await close();
  };
}

let failed = false;
try {
  const blank = await browser.newPage();
  await blank.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  await blank.goto(`${base}/blank`, { waitUntil: "load" });
  ssr = (await serverHtml(blank, ["/updates"]))["/updates"];
  await blank.close();
  const waiting = Object.entries(checks);
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      try { await next[1](); ok(next[0]); } catch (error) { failed = true; console.error(`FAIL  ${next[0]}`, error); }
    }
  }));
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
if (failed) process.exit(1);
console.log(`verify-updates-browser: PASS (${passed} checks)`);
