/**
 * The cinema of the founding price tells the truth: exactly as many seats as the campaign has, as many taken as are
 * taken, one kernel a minute, nobody cut, and no strip without a campaign.
 * Run: npm run verify:founding-cinema   (CINEMA_SHOTS=<dir> keeps the pictures)
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import puppeteer, { type Browser } from "puppeteer";
import { hallNumbers } from "../src/components/cinema/hall";
import { bucket, heapRows } from "../src/components/cinema/popcorn";
import { bundleStudio, hydrationProblems, serverHtml, studioHtml } from "./studio-browser-harness.mts";

const shots = process.env.CINEMA_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// ── Numbers ────────────────────────────────────────────────────────────────
for (let minutes = 1; minutes <= 400; minutes += 1) {
  const rows = heapRows(minutes);
  assert.equal(rows.reduce((sum, row) => sum + row, 0), minutes, `${minutes} kernels`);
  assert.ok(rows.every((row, i) => row > 0 && (i === 0 || row <= rows[i - 1])), `the heap of ${minutes} stands on its widest row`);
}
for (const minutes of [5, 15, 80, 150]) {
  const { svg, kernels } = bucket(minutes, "b");
  assert.equal(kernels, minutes);
  assert.equal(svg.match(/data-kernel=/g)?.length, minutes);
}
assert.deepEqual(hallNumbers({ total: 100, taken: 28 }), { total: 100, taken: 28 });
assert.deepEqual(hallNumbers({ total: 100, taken: 130 }), { total: 100, taken: 100 }, "never more taken than there are");
assert.deepEqual(hallNumbers({ total: 100, taken: -3 }), { total: 100, taken: 0 });
assert.deepEqual(hallNumbers({ total: Number.NaN, taken: 1 }), { total: 0, taken: 0 });
assert.deepEqual(hallNumbers({ total: 1000, taken: 1 }), { total: 100, taken: 1 }, "one of a thousand is not rounded away");
assert.deepEqual(hallNumbers({ total: 1000, taken: 999 }), { total: 100, taken: 99 }, "one that is left is not rounded away");

// ── Pictures ───────────────────────────────────────────────────────────────
const { appJs, appCss } = await bundleStudio(`
import { useRef, useState } from "react";
import "./src/components/layout/poster/poster.css";
import { Hall, FullHall, Star, starParts } from "./src/components/cinema/cinema";
import { FoundingStrip } from "./src/components/cinema/founding-strip";
import { createFonts } from "./src/components/create/create-font";
import { anuphan } from "./src/components/layout/poster/poster-font";
function Test() {
  const [now, set] = useState({ total: 100, taken: 28, full: false, active: true });
  const [closed, close] = useState(0);
  window.__set = set;
  const star = useRef(null), word = useRef(null), floor = useRef(null);
  const wide = typeof window !== "undefined" && innerWidth > 760;
  const founding = { active: now.active, total: now.total, remaining: now.total - now.taken, percentOff: 50 };
  return <div className={"pk " + createFonts + " " + anuphan.variable} style={{ background: "#fff8ee", padding: "90px 8px 20px" }} data-closed={closed}>
    <FoundingStrip founding={founding} onClose={() => close(n => n + 1)} />
    <div style={{ height: 40 }} />
    <FoundingStrip kind="bar" founding={founding} onClose={() => close(n => n + 1)} />
    <section ref={floor} className="cn-sunny" style={{ height: 620, overflow: "hidden", marginTop: 40 }}>
      <div className="cn-rays" />
      <p ref={word} className="cn-left" style={{ position: "absolute", left: "35%", top: 300, zIndex: 2 }}>เหลือ {founding.remaining}</p>
      <div ref={star} style={{ position: "absolute", right: 20, bottom: wide ? 60 : 6, width: wide ? 300 : 150, zIndex: 3 }}>{now.full ? null : <Star />}</div>
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 2 }}>
        {now.full
          ? <FullHall seats={now} room={() => ({ width: floor.current.clientWidth, height: 300, curve: 8, turn: 3, seed: 11, calm: 3 })} />
          : <Hall seats={now} scene={() => star.current && ({
              hall: wide ? { rows: [26, 23, 20, 17, 14], w: 1440, top: 90, curve: 104, turn: 12, tall: 300, grow: 3, seed: 5 } : { rows: [14, 13, 14, 13, 14, 13], w: 437, top: 40, curve: 26, turn: 7, tall: 250, seed: 5 },
              behind: [word.current, ...starParts(star.current)], floor: floor.current, star: { element: star.current, at: [.55, .94] },
            })} />}
      </div>
    </section>
  </div>;
}
const tree = <Test />;`);

// A browser for each window: a page in the back of a browser gets no animation frames.
const browsers: Browser[] = [];
const patience = setTimeout(() => { throw new Error("the check did not end within 90 seconds"); }, 90_000);
let server = "";
async function open(width: number, height: number) {
  const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
  browsers.push(browser);
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  // tsx names the functions inside `evaluate` with this.
  await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  await page.setViewport({ width, height });
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const { pathname, hostname } = new URL(request.url());
    if (hostname.endsWith("googleapis.com") || hostname.endsWith("gstatic.com")) return void request.continue();
    if (pathname === "/app.js") return void request.respond({ contentType: "text/javascript", body: appJs });
    if (pathname === "/app.css") return void request.respond({ contentType: "text/css", body: appCss });
    return void request.respond({ contentType: "text/html", body: studioHtml(server) });
  });
  await page.goto("http://studio.test/", { waitUntil: "load" });
  return { page, errors };
}
try {
  const blank = await open(800, 600);
  server = (await serverHtml(blank.page, ["/"]))["/"];
  await Promise.all([[1440, 1000], [390, 1000], [345, 1000]].map(async ([width, height]) => {
    const { page, errors } = await open(width, height);
    assert.deepEqual(await hydrationProblems(page), []);
    // The words of the page are measured in their own letters.
    await page.evaluate(() => document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))));
    const count = () => page.evaluate(() => {
      const kinds = [...document.querySelectorAll("[data-hall] [data-seat]")].map((seat) => seat.getAttribute("data-seat"));
      const of = (kind: string) => kinds.filter((found) => found === kind).length;
      const ground = document.querySelector("section")!.getBoundingClientRect();
      const word = document.querySelector("section .cn-left")!.getBoundingClientRect();
      const cut = [...document.querySelectorAll("[data-seat=person]")].filter((person) => {
        const box = person.getBoundingClientRect();
        const hidden = box.right > word.left && box.left < word.right && box.bottom > word.top && box.top < word.bottom;
        return hidden || box.left < Math.max(ground.left, 0) - 1 || box.right > Math.min(ground.right, innerWidth) + 1 || box.bottom > ground.bottom + 3;
      }).length;
      return { all: kinds.length, free: of("free"), person: of("person"), taken: of("taken"), cut };
    });
    for (const [total, taken] of [[100, 28], [100, 0], [100, 1], [100, 97], [50, 12], [120, 30], [1, 0]]) {
      await page.evaluate((next) => (window as unknown as { __set: (now: object) => void }).__set(next), { total, taken, full: false, active: true });
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const seen = await count();
      const at = `${total} seats, ${taken} taken at ${width}: ${JSON.stringify(seen)}`;
      assert.equal(seen.all, total, at);
      assert.equal(seen.free, total - taken, at);
      assert.equal(seen.person + seen.taken, taken, at);
      assert.equal(seen.cut, 0, at);
      if (taken === 28) assert.equal(seen.taken, 1, `the empty turquoise seat is the one he jumped out of, ${at}`);
      if (shots && [28, 97, 12].includes(taken)) await page.screenshot({ path: path.join(shots, `cinema-${total}-${taken}-${width}.png`) as `${string}.png` });
    }
    // Letters stay inside the strip and the bar, and every target is large enough.
    const strips = await page.evaluate(() => [...document.querySelectorAll(".cn-strip")].map((strip) => {
      const box = strip.getBoundingClientRect();
      const parts = [...strip.querySelectorAll("p b, p span, a, button, h2")].map((part) => part.getBoundingClientRect());
      const small = [...strip.querySelectorAll("a, button")].map((part) => part.getBoundingClientRect()).filter((part) => part.height < 44 || part.width < 44).length;
      const meet = parts.some((a, i) => parts.some((b, j) => i < j && a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1));
      return { inside: parts.every((part) => part.left >= box.left - 1 && part.right <= box.right + 1), small, meet, words: strip.textContent };
    }));
    assert.equal(strips.length, 2);
    for (const strip of strips) assert.ok(strip.inside && strip.small === 0 && !strip.meet, `at ${width}: ${JSON.stringify(strip)}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no sideways scroll at ${width}`);
    for (const button of await page.$$("[aria-label=ปิดข้อเสนอนี้]")) await button.click();
    assert.equal(await page.$eval("[data-closed]", (node) => node.getAttribute("data-closed")), "2");

    await page.evaluate(() => (window as unknown as { __set: (now: object) => void }).__set({ total: 100, taken: 100, full: true, active: true }));
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.deepEqual(await count().then(({ all, person }) => ({ all, person })), { all: 100, person: 100 }, "everybody has come");
    assert.equal(await page.$(".cn-strip"), null, "no strip when no seat is left");
    if (shots) await page.screenshot({ path: path.join(shots, `cinema-full-${width}.png`) as `${string}.png` });
    await page.evaluate(() => (window as unknown as { __set: (now: object) => void }).__set({ total: 100, taken: 28, full: false, active: false }));
    await page.waitForFunction(() => !document.querySelector(".cn-strip"));
    assert.deepEqual(errors, []);
  }));
} finally {
  clearTimeout(patience);
  await Promise.all(browsers.map((browser) => browser.close()));
}
console.log("verify-founding-cinema: OK");
