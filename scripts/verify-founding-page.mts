/**
 * `/founding`, the public campaign page. First the switch: which address exists in which state of the new public pages.
 * Then the page itself in a real browser, from fixed numbers: every state fits every window, says only what is true for
 * its numbers, and leads to the right place.
 * Run: npm run verify:founding-page   (FOUNDING_SHOTS=<dir> keeps the pictures, FOUNDING_ONLY=<words> runs some checks)
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import puppeteer, { type Page } from "puppeteer";
import type { FoundingPageProps } from "../src/components/prices/founding-page";
import { bundleStudio, hydrationProblems, serverHtml, studioHtml } from "./studio-browser-harness.mts";

const shots = process.env.FOUNDING_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const only = process.env.FOUNDING_ONLY ? new RegExp(process.env.FOUNDING_ONLY) : null;

// ── The switch ─────────────────────────────────────────────────────────────

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const publicPage = read("src/app/founding/page.tsx");
const preview = read("src/app/preview/founding/page.tsx");
assert.match(publicPage, /export default function Page\(\) \{\s*if \(newHomeState\(\) !== "on"\) notFound\(\);/, "/founding exists only when the public pages are on");
assert.match(publicPage, /generateMetadata\(\)[^{]*\{\s*if \(newHomeState\(\) !== "on"\) return \{\};/, "nothing is read from the database before the switch");
assert.match(preview, /if \(newHomeState\(\) === "off"\) notFound\(\);/, "the preview is closed while the pages are off");
assert.match(preview, /robots: \{ index: false, follow: false \}/, "search engines leave the preview alone");
for (const page of [publicPage, preview]) assert.match(page, /export const dynamic = "force-dynamic"/, "seats are read on every visit");
const proxy = read("src/proxy.ts");
assert.match(proxy.slice(proxy.indexOf("isPublicRoute"), proxy.indexOf("]);")), /^\s*"\/founding",/m, "nobody has to sign in for /founding");
assert.match(proxy.slice(proxy.indexOf("isPublicRoute"), proxy.indexOf("]);")), /^\s*"\/preview\/\(\.\*\)",/m, "nobody has to sign in for a preview");
console.log("ok  the switch");

// ── The page ───────────────────────────────────────────────────────────────

const { appJs, appCss } = await bundleStudio(`
import { FoundingPage } from "./src/components/prices/founding-page";
const Body = () => <FoundingPage {...globalThis.__props} />;
const tree = <Body />;`);

const plans = { pro: { name: "Pro", badge: "แนะนำ", price: 599 }, business: { name: "Business", badge: null, price: 990 } };
const props: FoundingPageProps = { founding: { active: true, remaining: 72, total: 100, percentOff: 50 }, plans, minuteQuota: true };
const states: Record<string, FoundingPageProps> = {
  open: props,
  last: { ...props, founding: { active: true, remaining: 1, total: 60, percentOff: 40 } },
  long: { ...props, minuteQuota: false, plans: { pro: { name: "Pro ครีเอเตอร์มืออาชีพ", badge: "ขายดีที่สุดในเดือนนี้", price: 12_990 }, business: { name: "Business สำหรับทีม", badge: "สำหรับทีมใหญ่", price: 99_900 } } },
  soldout: { ...props, founding: { active: false, remaining: 0, total: 100, percentOff: 50 } },
  none: { ...props, founding: { active: false, remaining: 0, total: 0, percentOff: 0 } },
};
const sizes = [[1440, 900], [1366, 600], [1920, 1080], [1024, 768], [820, 1180], [768, 1024], [430, 932], [390, 844], [360, 640]] as const;

const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
const patience = setTimeout(() => { throw new Error("the check did not end within 150 seconds"); }, 150_000);

const blank = await browser.newPage();
await blank.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
await blank.evaluateOnNewDocument((given) => { (globalThis as unknown as { __props: unknown }).__props = given; }, props as unknown as Record<string, unknown>);
await blank.setRequestInterception(true);
blank.on("request", (request) => void request.respond(request.url().endsWith("/app.js") ? { contentType: "text/javascript", body: appJs } : { contentType: "text/html", body: studioHtml("") }));
await blank.goto("http://studio.test/founding", { waitUntil: "load" });

const htmlOf: Record<string, string> = {};
for (const [name, given] of Object.entries(states)) {
  await blank.evaluate((value) => { (globalThis as unknown as { __props: unknown }).__props = value; }, given as unknown as Record<string, unknown>);
  htmlOf[name] = (await serverHtml(blank, ["/founding"]))["/founding"];
}

async function open(state: string, [width, height]: readonly [number, number], still = true, run = true) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  await page.evaluateOnNewDocument((given) => { (globalThis as unknown as { __props: unknown }).__props = given; }, states[state] as unknown as Record<string, unknown>);
  await page.setViewport({ width, height, hasTouch: width < 500 });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: still ? "reduce" : "no-preference" }]);
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const { pathname, hostname } = new URL(request.url());
    if (hostname.endsWith("googleapis.com") || hostname.endsWith("gstatic.com")) return void request.continue();
    if (pathname === "/app.js") return void request.respond({ contentType: "text/javascript", body: run ? appJs : "" });
    if (pathname === "/app.css") return void request.respond({ contentType: "text/css", body: appCss });
    if (pathname === "/founding") return void request.respond({ contentType: "text/html; charset=utf-8", body: studioHtml(htmlOf[state]) });
    if (pathname === "/home/first/boat.webp" || pathname === "/home/first/girl.webp") {
      return void request.respond({ contentType: "image/webp", body: readFileSync(path.join("public", pathname)) });
    }
    const type = pathname.endsWith(".svg") ? "image/svg+xml" : pathname.endsWith(".jpg") ? "image/jpeg" : pathname.endsWith(".mp4") ? "video/mp4" : null;
    if (!type || !/^\/(create|brand)\//.test(pathname)) return void request.respond({ status: 404, body: "" });
    return void request.respond({ contentType: type, body: readFileSync(path.join("public", pathname)) });
  });
  await page.goto("http://studio.test/founding", { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return { page, errors, end: () => context.close() };
}

const drawn = (page: Page) => page.waitForFunction(() => {
  const hall = document.querySelector("[data-hall]");
  return !hall || hall.childElementCount > 0;
});

/** Everything that is wrong with how the page stands in its window. */
const wrongs = (page: Page) => page.evaluate(() => {
  const found: string[] = [];
  const width = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > width) found.push("scrolls sideways: " + document.documentElement.scrollWidth);
  const seen = (node: Element) => node.checkVisibility({ visibilityProperty: true }) && !node.closest("[inert], .cn-said");
  for (const node of document.querySelectorAll<HTMLElement>(".cn-page *")) {
    if (!seen(node) || node.closest("svg, [aria-hidden]")) continue;
    const own = [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent!.trim());
    if (!own) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    // Words that are cut with "…" end where their box ends.
    const box = (getComputedStyle(node).textOverflow === "ellipsis" ? node : range).getBoundingClientRect();
    const words = node.textContent!.trim().slice(0, 30);
    if (parseFloat(getComputedStyle(node).fontSize) < 15.99) found.push("small words: " + words);
    if (box.left < -.5 || box.right > width + .5) found.push(`outside the window: ${words} ${Math.round(box.left)}..${Math.round(box.right)}`);
  }
  for (const node of document.querySelectorAll<HTMLElement>("a, button")) {
    if (!seen(node)) continue;
    const box = node.getBoundingClientRect();
    if (box.height < 43.9 || box.width < 43.9) found.push(`small target: ${node.textContent} ${Math.round(box.width)}x${Math.round(box.height)}`);
  }
  // Nothing lies over the words of the poster, and nothing over the words on the seats.
  const rectOf = (selector: string) => [...document.querySelectorAll(selector)].filter(seen).map((node) => ({ selector, box: node.getBoundingClientRect() }));
  const apart = (names: string[]) => {
    const all = names.flatMap(rectOf);
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => {
      const wide = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
      const high = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
      if (wide > 2 && high > 2) found.push(`${a.selector} on ${b.selector}: ${Math.round(wide)}x${Math.round(high)}`);
    }));
  };
  apart([".cn-off", ".cn-act .cn-go", ".cn-left"]);
  for (const seat of [".cn-pro", ".cn-biz"]) apart([seat + " .cn-half", seat + " .cn-once", seat + " .cn-buy"]);
  for (const seat of [".cn-pro", ".cn-biz"]) apart([seat + " .cn-tag", seat + " h3 .pk-tt"]);
  return found;
});

let count = 0;
const failed: string[] = [];
const check = async (name: string, work: () => Promise<void>) => {
  if (only && !only.test(name)) return;
  try { await work(); count += 1; console.log("ok  " + name); }
  catch (error) { failed.push(name); console.error("FAIL " + name + "\n" + (error instanceof Error ? error.message : String(error))); }
};

const jobs: (() => Promise<void>)[] = [];
for (const state of Object.keys(states)) {
  for (const size of sizes) {
    jobs.push(() => check(`${state} ${size.join("x")}`, async () => {
      const { page, errors, end } = await open(state, size);
      await drawn(page);
      await page.evaluate(() => Promise.all(Array.from(document.querySelectorAll<HTMLImageElement>(".cn-photo img"), (img) => img.decode())));
      // Check the painted phone viewport, not just the accessible name or a full-page capture.
      if (state === "open" && size[0] <= 390) {
        const first = await page.screenshot({ path: shots ? path.join(shots, `poster-${size.join("x")}.png`) : undefined });
        const lines = await page.$$eval(".cn-mark .rw", (rows) => rows.map((row) => {
          const { x, y, width, height } = row.getBoundingClientRect();
          return { left: Math.round(x), top: Math.round(y), width: Math.floor(width), height: Math.floor(height) };
        }));
        assert.equal(lines.length, 2);
        for (const rect of lines) {
          const ink = await sharp(first).extract(rect).extractChannel("red").raw().toBuffer();
          assert.ok(ink.filter((red) => red < 80).length > ink.length * .08, "dark lettering on both lines of the yellow poster");
        }
      }
      if (shots && (size[0] === 1440 || size[0] === 390 || size[0] === 820 || size[1] === 640 || size[1] === 600)) {
        await page.screenshot({ path: path.join(shots, `campaign-${state}-${size[0]}x${size[1]}.png`), fullPage: true });
      }
      assert.deepEqual(await wrongs(page), []);
      const { founding } = states[state];
      const isOpen = founding.active && founding.remaining > 0;
      const now = await page.evaluate(() => {
        const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
        const poster = box(".cn-poster")!;
        const button = box(".cn-act .cn-go")!;
        return {
          text: document.querySelector<HTMLElement>(".cn-page")!.innerText.replace(/\s+/g, " "),
          title: document.querySelector("h1")!.getAttribute("aria-label"),
          links: [...document.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")]),
          seats: [document.querySelectorAll("[data-seat]").length, document.querySelectorAll('[data-seat="free"]').length],
          letters: Math.min(...[...document.querySelectorAll("h1 .rw, h2 .rw")].map((row) => parseFloat(getComputedStyle(row).fontSize))),
          grounds: [...document.querySelectorAll(".cn-sunny")].map((node) => getComputedStyle(node).backgroundColor),
          whole: poster.height >= (innerWidth > 760 && innerHeight > innerWidth ? innerHeight / 2 : innerHeight - 1) && button.bottom < Math.min(poster.bottom, innerHeight),
          hall: !!document.querySelector("[data-hall]"),
        };
      });
      assert.ok(now.whole, "the first screen is the poster, with its button in sight");
      assert.ok(now.letters > 40, "the lettering is large: " + now.letters);
      const goes = (words: string) => now.links.filter(([text]) => text === words).map(([, href]) => href);
      assert.deepEqual(goes("เข้าสู่ระบบ"), ["/login"]);
      assert.ok(!/ต่อปี|สำหรับ 1 ปี|ปีที่สอง|ตลอดไป/.test(now.text), "no sum for a year and no promise");
      assert.deepEqual(now.seats, [founding.total, isOpen ? founding.remaining : 0], "the seats in the picture are the seats that are left");
      if (isOpen) {
        assert.deepEqual(goes("จองที่นั่งของคุณ"), ["/pricing"]);
        assert.ok(now.text.includes(`เหลือ ${founding.remaining} จาก ${founding.total} ที่นั่ง`));
        assert.ok(now.text.includes(`สำหรับ ${founding.total} คนแรก`));
        assert.ok(now.links.some(([, href]) => href === "/pricing#plan-pro") && now.links.some(([, href]) => href === "/pricing#plan-business"));
        assert.ok(!goes("ทดลองใช้ฟรี 7 วัน").length);
      } else {
        assert.deepEqual(goes("ทดลองใช้ฟรี 7 วัน"), ["/register"]);
        assert.ok(!/จองที่นั่ง|เหลือ \d|ลด \d|ลดครึ่ง|คนแรก/.test(now.text), "nothing is offered that is gone");
        assert.equal(now.title, founding.total > 0 ? "ครบ 100 ที่แล้ว ขอบคุณทุกคน" : "ราคาผู้ก่อตั้ง ปิดรับแล้ว");
        assert.equal(now.hall, founding.total > 0);
      }
      assert.deepEqual([...new Set(now.grounds)], [founding.total ? "rgb(255, 196, 0)" : "rgb(255, 61, 31)"], "yellow only for the campaign");
      assert.deepEqual(errors, []);
      await end();
    }));
  }
}

jobs.push(() => check("prices are those of the plans", async () => {
  const say = async (state: string) => {
    const { page, end } = await open(state, [1440, 900]);
    const found = await page.evaluate(() => [...document.querySelectorAll(".cn-price .cn-said, .cn-half")].map((node) => node.textContent));
    await end();
    return found;
  };
  // 10 months are paid for 12: 599 → 499 a month, 990 → 825. With half off: 250 and 413 (rounded).
  assert.deepEqual(await say("open"), ["฿250", "ลดครึ่งราคา", "฿413", "ลดครึ่งราคา"]);
  assert.deepEqual(await say("last"), ["฿300", "ลด 40%", "฿495", "ลด 40%"]);
  assert.deepEqual(await say("soldout"), ["฿499", "฿825"]);
}));

jobs.push(() => check("the first html has everything, and the browser agrees with it", async () => {
  for (const state of ["open", "soldout", "none"]) {
    const { page, end } = await open(state, [1440, 900], true, false);
    const text = await page.evaluate(() => document.querySelector<HTMLElement>(".cn-page")!.innerText);
    assert.ok(text.includes("สคริปต์เดียว"), text);
    assert.ok(text.includes(state === "open" ? "เหลือ 72 จาก 100" : "ทดลองใช้ฟรี 7 วัน"), state + " without any script: " + text.slice(0, 400));
    await end();
    const live = await open(state, [1440, 900]);
    assert.deepEqual(await hydrationProblems(live.page), [], state);
    assert.deepEqual(live.errors, [], state);
    await live.end();
  }
}));

jobs.push(() => check("clips play in sight only, and never against the wish for less motion", async () => {
  for (const still of [false, true]) {
    const { page, end } = await open("open", [1440, 900], still);
    const playing = () => page.evaluate(() => [...document.querySelectorAll("video")].filter((clip) => !clip.paused).length);
    assert.equal(await playing(), 0, "nothing plays below the screen");
    await page.evaluate(() => document.querySelector(".cn-gets")!.scrollIntoView({ block: "center" }));
    if (still) {
      await page.evaluate(() => new Promise((done) => setTimeout(done, 500)));
      assert.equal(await playing(), 0);
    } else {
      await page.waitForFunction(() => [...document.querySelectorAll("video")].every((clip) => !clip.paused));
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForFunction(() => [...document.querySelectorAll("video")].every((clip) => clip.paused));
    }
    await end();
  }
}));

jobs.push(() => check("the bar of the phone and the keyboard", async () => {
  const { page, end } = await open("open", [390, 844]);
  const bar = () => page.$eval(".cn-follow", (node) => [node.hasAttribute("data-up"), (node as HTMLElement).inert]);
  assert.deepEqual(await bar(), [false, true], "the poster has its own button");
  const to = (selector: string) => page.$eval(selector, (node) => node.scrollIntoView({ block: "center" }));
  await to(".cn-gets");
  await page.waitForSelector(".cn-follow[data-up]");
  assert.deepEqual(await bar(), [true, false]);
  if (shots) await page.screenshot({ path: path.join(shots, "campaign-bar-390x844.png") });
  await to(".cn-pro .cn-go");
  await page.waitForSelector(".cn-follow:not([data-up])");
  await to(".cn-end");
  await page.waitForSelector(".cn-follow[data-up]");
  await end();

  const wide = await open("open", [1440, 900]);
  const order: (string | null)[] = [];
  for (let i = 0; i < 9; i += 1) {
    await wide.page.keyboard.press("Tab");
    order.push(await wide.page.evaluate(() => document.activeElement?.getAttribute("href") ?? null));
  }
  assert.deepEqual(order.slice(0, 8), ["/", "/login", "/pricing", "/pricing", "/pricing#plan-pro", "/pricing#plan-business", "/pricing", "/"]);
  await wide.end();
}));

try {
  await Promise.all(Array.from({ length: 5 }, async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await job(); }));
  assert.deepEqual(failed, [], "every check passes");
  console.log(`verify-founding-page: OK (${count} checks)`);
} finally {
  clearTimeout(patience);
  await browser.close();
}
