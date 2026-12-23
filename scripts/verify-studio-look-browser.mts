/**
 * The new frame in a real browser: the page inside never remounts when the look
 * changes, the server HTML hydrates cleanly, and the menu fits every screen.
 * Run: npm run verify:studio-look-browser   (STUDIO_LOOK_SHOTS=<dir> also saves pictures)
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { build } from "esbuild";
import postcss from "postcss";
import puppeteer, { type Page } from "puppeteer";
import tailwindcss from "@tailwindcss/postcss";

const root = process.cwd();
const shots = process.env.STUDIO_LOOK_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const entry = `
import React, { useEffect } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server.browser";
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
function Body() {
  useEffect(() => { window.__mounts = (window.__mounts ?? 0) + 1; }, []);
  return <div id="body"><h1 className="text-2xl font-bold">เนื้อหาเดิมของหน้า</h1>
    {Array.from({ length: 40 }, (_, i) => <p key={i} className="py-2 text-sm">บรรทัดที่ {i + 1}</p>)}<p id="last">บรรทัดสุดท้าย</p></div>;
}
const tree = <DashboardLayout><Body /></DashboardLayout>;
window.__ssr = () => renderToString(tree);
if (document.getElementById("root").childElementCount) {
  hydrateRoot(document.getElementById("root"), tree, { onRecoverableError: (e) => (window.__hydration ??= []).push(String(e)) });
}`;
const stubs: Record<string, string> = {
  "next/link": `import React from "react"; export default React.forwardRef(function Link({prefetch,...p},ref){return <a ref={ref} {...p} onClick={(e)=>{p.onClick?.(e);if(!e.defaultPrevented&&p.target!=="_blank"){e.preventDefault();window.__go(p.href)}}}/>})`,
  "next/navigation": `import {useSyncExternalStore} from "react"; const ls=new Set(); if(typeof window!=="undefined")window.__go=(href)=>{history.pushState(null,"",href);ls.forEach(l=>l())}; export const usePathname=()=>useSyncExternalStore(l=>{ls.add(l);return()=>ls.delete(l)},()=>location.pathname,()=>window.location.pathname); export const useRouter=()=>({push:(h)=>window.__go(h),prefetch(){}}); export const useSearchParams=()=>new URLSearchParams();`,
  "next/font/google": `export const Anuphan=()=>({variable:"font-anuphan"})`,
  "@clerk/nextjs": `export const getToken=async()=>null; export const useClerk=()=>({signOut(){window.__signedOut=true}})`,
  "@/lib/client-telemetry": `export const trackEvent=(name,o)=>(window.__events??=[]).push([name,o?.properties])`,
};
const [bundle, css] = await Promise.all([
  build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" },
    bundle: true, write: false, outdir: "out", format: "iife", platform: "browser", jsx: "automatic",
    tsconfig: "tsconfig.json",
    define: { "process.env": "{}", "process.env.NODE_ENV": '"development"', "process.env.NEXT_PUBLIC_AI_TEMPLATE_STORE": '"1"' },
    plugins: [{ name: "stubs", setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => args.path in stubs ? { path: args.path, namespace: "stub" } : undefined);
      b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ loader: "tsx", resolveDir: root, contents: stubs[args.path] }));
    } }],
  }),
  postcss([tailwindcss()]).process(readFileSync("src/app/globals.css", "utf8"), { from: "src/app/globals.css" }),
]);
const output = (ext: string) => bundle.outputFiles.find((file) => file.path.endsWith(ext))?.text ?? "";
const appJs = output(".js");
const appCss = `${css.css}\n${output(".css")}\n.font-anuphan{--font-anuphan:"Anuphan"}`;

const team = {
  role: "ADMIN", name: "Fixture", plan: "PRO", effectivePlan: "PRO", minuteQuota: true, minutesLimit: 100, minutesUsed: 12,
  internalAiTester: true, templateTeam: true, heroScriptAllowed: true, newLookAvailable: true,
};
let me: Record<string, unknown> = team;
let ssr = "";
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
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://x");
  const send = (type: string, body: string | Buffer) => { res.writeHead(200, { "Content-Type": type }); res.end(body); };
  if (pathname === "/app.js") return send("text/javascript", appJs);
  if (pathname === "/app.css") return send("text/css", appCss);
  if (pathname === "/brand/logo-row.svg") return send("image/svg+xml", readFileSync(`public${pathname}`));
  if (pathname === "/api/user/me") return send("application/json", JSON.stringify(me));
  if (pathname === "/api/updates") return send("application/json", JSON.stringify({ currentVersion: "v1", unreadCount: 2, unreadStyleDropCount: 1, attentionUpdate: strips ? news : null }));
  if (pathname === "/api/convert/first-clip") return send("application/json", JSON.stringify(strips ? ask : { show: false }));
  if (pathname === "/api/notifications") return send("application/json", "[]");
  if (pathname.startsWith("/api/")) return send("application/json", "{}");
  return send("text/html;charset=utf-8", `<!doctype html><html lang="th" class="dark"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anuphan:wght@400;500;600;700&display=swap"><link rel="stylesheet" href="/app.css"><body><div id="root">${pathname === "/blank" ? "" : ssr}</div><script src="/app.js"></script></body></html>`);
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
    await page.goto(base + pathname, { waitUntil: "load" });
    return { page, problems, close: () => context.close() };
  };
  const mounts = (page: Page) => page.evaluate(() => (window as unknown as { __mounts: number }).__mounts);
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
  ssr = await blank.page.evaluate(() => (window as unknown as { __ssr: () => string }).__ssr());
  await blank.close();
  assert.ok(ssr.includes("data-classic-frame"), "the shared page HTML carries the old frame");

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
  const go = (page: Page, href: string) => page.evaluate((to) => (window as unknown as { __go: (href: string) => void }).__go(to), href);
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
} catch (error) {
  failure = error;
}
// browser.close() can hang on Windows; the result is already known.
await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 3_000))]);
server.close();
if (failure) { console.error(failure); process.exit(1); }
console.log(`verify-studio-look-browser: PASS (${passed} checks)`);
process.exit(0);
