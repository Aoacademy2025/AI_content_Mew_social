/**
 * `/pricing` in a real browser, from fixed answers. Every way to pay in the new look sends the request of the old look,
 * byte for byte; every state fits every window; the sum for a year stands in the payment window and nowhere else; and
 * without the campaign nothing of it is left.
 * Run: npm run verify:pricing-page   (PRICING_SHOTS=<dir> keeps the pictures, PRICING_ONLY=<words> runs some checks)
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import puppeteer, { type Browser, type Page } from "puppeteer";
import type { PlanConfig } from "../src/lib/plan-config";
import type { PricingProps } from "../src/components/prices/use-pricing";
import { bundleStudio, hydrationProblems, serverHtml, studioHtml } from "./studio-browser-harness.mts";

const logo = readFileSync("public/brand/logo-row.svg");
const shots = process.env.PRICING_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const only = process.env.PRICING_ONLY ? new RegExp(process.env.PRICING_ONLY) : null;

const { appJs, appCss } = await bundleStudio(`
import { Toaster } from "sonner";
import { usePathname } from "next/navigation";
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
import { PricingLook } from "./src/app/(dashboard)/pricing/pricing-look";
import { GuestPricing, GuestPricingFrame } from "./src/app/(dashboard)/pricing/guest-pricing";
const Body = () => {
  // The auth routes leave the dashboard layout, as they do in the app.
  if (usePathname() !== "/pricing") return null;
  const { guest, ...props } = globalThis.__props;
  if (guest) return <GuestPricingFrame><GuestPricing {...props} /></GuestPricingFrame>;
  return <DashboardLayout><PricingLook heading={<h1>เลือกแพ็กที่ใช่</h1>} {...props} /></DashboardLayout>;
};
const tree = <><Body /><Toaster /></>;`);

// ── The fixed answers ──────────────────────────────────────────────────────

// The words the team starts with. Nothing is read from a database.
process.env.DATABASE_URL ??= "file:./not-there.db";
const { PLAN_CONFIG_DEFAULTS: words } = await import("../src/lib/plan-config");
const tier = (key: string) => ({
  price: Number(words[key + "_price"]), name: words[key + "_name"], badge: words[key + "_badge"] || null,
  tagline: words[key + "_tagline"], features: words[key + "_features"].split("|"),
});
const plans: PlanConfig = { free: tier("free"), pro: tier("pro"), business: tier("business") };
/** What the team may write one day. */
const longPlans: PlanConfig = {
  free: { ...plans.free, name: "เริ่มต้นฟรี", badge: "เหมาะกับคนที่อยากลองก่อน" },
  pro: { ...plans.pro, name: "Pro ครีเอเตอร์มืออาชีพ", price: 12_990, badge: "ขายดีที่สุดในเดือนนี้", tagline: "สำหรับครีเอเตอร์ที่ลงคลิปทุกวันและอยากได้คลิปที่หน้าตาเป็นแบรนด์ของตัวเองทุกคลิป", features: Array.from({ length: 24 }, (_, i) => "ความสามารถข้อที่ " + (i + 1) + " ที่ทีมงานเขียนไว้ยาวมาก เพื่อบอกให้ครบว่าได้อะไรบ้างในแผนนี้โดยไม่ตกหล่น") },
  business: { ...plans.business, name: "Business สำหรับทีม", price: 99_900, badge: "สำหรับทีมใหญ่", features: ["https://example.test/" + "a".repeat(90)] },
};

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
type Body = Record<string, unknown>;
const person = { id: "person-1", role: "USER", name: "Fixture", minuteQuota: true, newLookAvailable: true };
const accounts = {
  trial: { ...person, plan: "PRO", effectivePlan: "PRO", trialStartedAt: inDays(-1), trialEndsAt: inDays(5.5), minutesUsed: 0, minutesLimit: 15 },
  lastDay: { ...person, plan: "PRO", effectivePlan: "PRO", trialStartedAt: inDays(-6), trialEndsAt: inDays(1.2), minutesUsed: 0, minutesLimit: 15 },
  ended: { ...person, plan: "FREE", effectivePlan: "FREE", trialStartedAt: inDays(-20), trialEndsAt: null, minutesUsed: 1, minutesLimit: 5 },
  used: { ...person, plan: "FREE", effectivePlan: "FREE", trialStartedAt: inDays(-20), trialEndsAt: null, minutesUsed: 5, minutesLimit: 5 },
  pro: { ...person, plan: "PRO", effectivePlan: "PRO", subStatus: "active", billingPeriod: "monthly", hasStripeSubscription: true, minutesUsed: 31, minutesLimit: 80 },
  year: { ...person, plan: "PRO", effectivePlan: "PRO", subStatus: "active", billingPeriod: "annual", hasStripeSubscription: true, minutesUsed: 31, minutesLimit: 80 },
  pastDue: { ...person, plan: "PRO", effectivePlan: "PRO", subStatus: "past_due", billingPeriod: "monthly", hasStripeSubscription: true, minutesUsed: 80, minutesLimit: 80 },
  cash: { ...person, plan: "BUSINESS", effectivePlan: "BUSINESS", planExpiresAt: inDays(6), minutesUsed: 40, minutesLimit: 150 },
  cashPro: { ...person, plan: "PRO", effectivePlan: "PRO", planExpiresAt: inDays(6), minutesUsed: 40, minutesLimit: 80 },
} satisfies Record<string, Body>;
type Account = keyof typeof accounts | "nobody" | "silent";

const props: PricingProps = {
  initialPlans: plans, initialFounding: { active: true, remaining: 72, total: 100, percentOff: 50 }, foundingMember: false,
  expiringGrant: null, paymentResult: null, acquisitionSource: null, preferredPeriod: null, minuteQuotaEnabled: true,
  preserveTrialOnConvert: true, monthlyPromptpayOffered: { PRO: false, BUSINESS: false }, promptpayMonthlyEnabledFlag: false, cancelReturn: {},
};
const over = { active: false, remaining: 0, total: 100, percentOff: 50 };
const byMonth = { monthlyPromptpayOffered: { PRO: true, BUSINESS: true }, promptpayMonthlyEnabledFlag: true };

// ── The browser ────────────────────────────────────────────────────────────

const browsers: Browser[] = [];
const patience = setTimeout(() => { throw new Error("the check did not end within 170 seconds"); }, 170_000);

type Asked = { address: string; body: unknown };
type World = {
  me: Account; look: "poster" | "classic"; size: readonly [number, number]; more?: Partial<PricingProps> & { guest?: boolean };
  /** What the payment and coupon routes answer. */
  answer?: (address: string, body: Body) => { status?: number; body: Body; after?: number } | "cut";
  credits?: boolean; still?: boolean; hash?: string;
};
type Visit = { page: Page; asked: Asked[]; left: () => string | null; world: World };
const PAY = "http://pay.test/next";
/** A payment page that never opens. */
const NOWHERE = "http://pay.test/nowhere";
/** A payment page that takes 13 seconds. */
const SLOW = "http://pay.test/slow";

const htmlOf = new Map<string, string>();
let blank: Page;
/** One at a time: the page that renders for the server is shared. */
let turn: Promise<unknown> = Promise.resolve();
function serverSays(more: Partial<PricingProps>, credits: boolean): Promise<string> {
  const key = JSON.stringify([more, credits]);
  const next = turn.then(async () => {
    if (!htmlOf.has(key)) {
      await blank.evaluate((given, on) => {
        (globalThis as unknown as { __props: unknown }).__props = given;
        // The server has the same switch as the browser, for this one drawing.
        delete (Object.prototype as unknown as Body).NEXT_PUBLIC_CREDITS_LIVE;
        if (on) Object.defineProperty(Object.prototype, "NEXT_PUBLIC_CREDITS_LIVE", { value: "1", enumerable: false, configurable: true });
      }, { ...props, ...more } as unknown as Body, credits);
      htmlOf.set(key, (await serverHtml(blank, ["/pricing"]))["/pricing"]);
    }
    return htmlOf.get(key)!;
  });
  turn = next.catch(() => {});
  return next;
}

async function visit(browser: Browser, world: World): Promise<Visit & { end: () => Promise<void> }> {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const errors: string[] = [];
  const asked: Asked[] = [];
  let left: string | null = null;
  page.on("pageerror", (error) => errors.push(String(error)));
  const html = studioHtml(await serverSays(world.more ?? {}, !!world.credits));
  // tsx names the functions inside "evaluate" with this.
  await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  await page.evaluateOnNewDocument((given, look, credits) => {
    (globalThis as unknown as { __props: unknown }).__props = given;
    // The bundle has an empty environment: this is how one page gets one switch.
    if (credits) Object.defineProperty(Object.prototype, "NEXT_PUBLIC_CREDITS_LIVE", { value: "1", enumerable: false });
    if (location.hostname !== "studio.test") return;
    localStorage.setItem("studio-look-available", "1");
    localStorage.setItem("studio-look-preference", look);
  }, { ...props, ...world.more } as unknown as Body, world.look, !!world.credits);
  await page.setViewport({ width: world.size[0], height: world.size[1], hasTouch: world.size[0] < 500 });
  if (world.still) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const { pathname, hostname, href } = new URL(request.url());
    const json = (body: unknown, status = 200) => void request.respond({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (hostname.endsWith("googleapis.com") || hostname.endsWith("gstatic.com")) return void request.continue();
    if (href === NOWHERE) return void request.respond({ status: 204 });
    if (href === SLOW) return void setTimeout(() => { left = href; void request.respond({ contentType: "text/html", body: "<title>pay</title>" }).catch(() => { left = null; }); }, 13_000);
    if (hostname === "pay.test") { left = href; return void request.respond({ contentType: "text/html", body: "<title>pay</title>" }); }
    if (pathname === "/app.js") return void request.respond({ contentType: "text/javascript", body: appJs });
    if (pathname === "/brand/logo-row.svg") return void request.respond({ contentType: "image/svg+xml", body: logo });
    if (pathname === "/app.css") return void request.respond({ contentType: "text/css", body: appCss });
    if (pathname === "/register") { left = pathname; return void request.respond({ contentType: "text/html", body: "<title>register</title>" }); }
    if (pathname === "/api/user/me") {
      asked.push({ address: pathname, body: null });
      if (world.me === "nobody") return json({ error: "unauthorized" }, 401);
      if (world.me === "silent") return json({ error: "internal" }, 500);
      return json(accounts[world.me]);
    }
    if (/^\/api\/(payments|coupons)\//.test(pathname)) {
      const body = JSON.parse(request.postData() ?? "null") as Body;
      asked.push({ address: request.method() + " " + pathname, body });
      const answer = world.answer?.(pathname, body) ?? { body: { url: PAY } };
      if (answer === "cut") return void request.abort();
      // The page may have given up on it meanwhile.
      return void setTimeout(() => void request.respond({ status: answer.status ?? 200, contentType: "application/json", body: JSON.stringify(answer.body) }).catch(() => {}), answer.after ?? 0);
    }
    if (pathname === "/api/updates") return json({ currentVersion: "v1", unreadCount: 0, unreadStyleDropCount: 0, attentionUpdate: null });
    if (pathname === "/api/convert/first-clip") return json({ show: false });
    if (pathname === "/api/notifications") return json([]);
    if (pathname === "/api/videos/jobs/active") return json({ making: [], ready: [], failed: [] });
    if (pathname.startsWith("/api/")) return json({});
    if (/\.\w+$/.test(pathname)) return void request.respond({ status: 404, body: "" });
    return void request.respond({ contentType: "text/html", body: html });
  });
  await page.goto("http://studio.test/pricing" + (world.hash ?? ""), { waitUntil: "load" });
  await page.waitForSelector(world.look === "poster" ? ".pr .pr-plans" : "#plan-pro", { timeout: 30_000 });
  if (world.me !== "silent") await page.waitForFunction((poster) => !document.querySelector(poster ? ".pr [aria-busy]" : ".animate-spin"), {}, world.look === "poster");
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))));
  return {
    page, asked, world, left: () => left,
    async end() {
      assert.deepEqual(errors, [], "no error in the page");
      assert.deepEqual(left ? [] : await hydrationProblems(page), [], "the server and the browser draw the same");
      await context.close();
    },
  };
}
const until = (page: Page, words: string, selector: string) =>
  page.waitForFunction((find: string, where: string) => [...document.querySelectorAll(where)].some((node) => node.textContent?.includes(find)), { timeout: 20_000 }, words, selector);
/** Presses the first thing with these words. */
async function press(page: Page, selector: string, words: string) {
  const found = await page.evaluateHandle((where: string, find: string) => [...document.querySelectorAll<HTMLElement>(where)].find((node) => node.textContent?.includes(find)) ?? null, selector, words);
  const node = found.asElement();
  assert.ok(node, "there is a " + selector + " with " + words);
  await (node as import("puppeteer").ElementHandle<HTMLElement>).evaluate((element) => element.click());
}

// ── The checks ─────────────────────────────────────────────────────────────

const DESKTOP = [1440, 900] as const;
const PHONE = [390, 844] as const;
const SMALL = [360, 640] as const;
const LAPTOP = [1366, 600] as const;
const TABLET = [820, 1100] as const;
const checks: [name: string, run: (browser: Browser) => Promise<void>][] = [];

/** What every state must keep, in every window. */
async function looksRight({ page, world }: Visit, name: string) {
  const at = name + " at " + world.size.join("x");
  const campaign = !world.more?.foundingMember && world.more?.initialFounding !== over && !(world.more?.initialFounding && world.more.initialFounding.remaining === 0);
  const seen = await page.evaluate(() => {
    const root = document.querySelector(".pr")!;
    const view = document.querySelector(".pr-view")!;
    const shown = (node: Element) => node.checkVisibility({ visibilityProperty: true }) && !node.closest(".pr-said, svg, details:not([open]) > :not(summary)");
    const small: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement!;
      if (node.textContent!.trim() && shown(parent) && parseFloat(getComputedStyle(parent).fontSize) < 15.99) small.push(node.textContent + " " + getComputedStyle(parent).fontSize);
    }
    const targets = [...root.querySelectorAll("a, button, summary, .pr-tog label, input:not([type=radio])")].filter(shown).map((node) => ({ words: node.textContent, box: node.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 43.5 || box.height < 43.5).map(({ words, box }) => words + " " + Math.round(box.width) + "x" + Math.round(box.height));
    // On a seat no words lie on other words, and none hang over the edge of the page.
    const seats = [...root.querySelectorAll(".pr-seat")].flatMap((seat) => {
      const edge = view.getBoundingClientRect();
      const parts = [...seat.querySelectorAll(".pr-name .pk-tt, .pr-tag, .pr-price .pk-tt, .pr-price > span:last-child, .pr-terms > span, .pr-save, .pr-go, .pr-go2, .pr-still")].filter(shown)
        .map((node) => ({ words: node.textContent!.slice(0, 40), box: node.getBoundingClientRect(), pad: node.matches(".pk-tt") ? .16 : 0 }));
      const over = parts.filter(({ box }) => box.left < edge.left - 1 || box.right > edge.left + view.clientWidth + 1).map(({ words }) => words + " leaves the page");
      return over.concat(parts.flatMap((a, i) => parts.slice(i + 1).filter((b) => {
        const [ah, bh] = [a.box.height * a.pad, b.box.height * b.pad];
        return a.box.right > b.box.left + 2 && a.box.left < b.box.right - 2 && a.box.bottom - ah > b.box.top + bh + 2 && a.box.top + ah < b.box.bottom - bh - 2;
      }).map((b) => a.words + " | " + b.words)));
    });
    // The head: nobody sits behind the words.
    const word = root.querySelector(".cn-left")?.getBoundingClientRect();
    const hidden = word ? [...root.querySelectorAll("[data-seat=person]")].filter((node) => { const box = node.getBoundingClientRect(); return box.right > word.left && box.left < word.right && box.bottom > word.top && box.top < word.bottom; }).length : 0;
    const kinds = [...root.querySelectorAll("[data-seat]")].map((node) => node.getAttribute("data-seat"));
    return {
      small, targets, seats, hidden, free: kinds.filter((kind) => kind === "free").length, all: kinds.length,
      wide: document.documentElement.scrollWidth > innerWidth || view.scrollWidth > view.clientWidth + 1,
      cut: [...root.querySelectorAll(".pr-get, .pr-pick, .pr-note, .pr-rest")].filter((node) => node.scrollWidth > node.clientWidth + 8).map((node) => node.className),
      sunny: !!root.querySelector(".cn-sunny, .pr-sun, .cn-left, .pr-star"),
      tickets: [...root.querySelectorAll(".cn-save")].map((node) => node.closest(".pr-seat")?.id),
      turquoise: [...root.querySelectorAll(".pk-go")].filter(shown).length,
      sums: root.querySelector(".pr-pay") ? [] : [...root.textContent!.matchAll(/฿[\d,]+/g)].map(([sum]) => sum),
      words: root.textContent!,
      // Without the lines the team writes.
      ours: [...root.querySelectorAll(".pr-all")].reduce((text, node) => text.replace(node.textContent!, ""), root.textContent!),
    };
  });
  assert.deepEqual(seen.small, [], "letters of 16 and more, " + at);
  assert.deepEqual(seen.targets, [], "targets of 44 and more, " + at);
  assert.deepEqual(seen.seats, [], "words on a seat stay clear, " + at);
  assert.deepEqual(seen.cut, [], "nothing is cut, " + at);
  assert.equal(seen.wide, false, "no sideways scroll, " + at);
  assert.equal(seen.hidden, 0, "nobody sits behind the words, " + at);
  assert.ok(seen.turquoise <= 1, "one main button, " + at);
  assert.equal(seen.sunny, campaign, "yellow only while the founding price runs, " + at);
  // A member keeps the founding price on a bigger plan, and only there and without a running subscription.
  assert.deepEqual(seen.tickets, name.endsWith("month") ? [] : world.more?.foundingMember && world.me !== "pro" ? ["plan-business"] : [], "the founding price where it holds, " + at);
  if (campaign) {
    const { remaining, total, percentOff } = world.more?.initialFounding ?? props.initialFounding;
    assert.ok(seen.words.includes(`รายปีลด ${percentOff}%`), "annual discount stays visible, " + at);
    assert.deepEqual([seen.free, seen.all], [remaining, total], "every seat can be counted, " + at);
  } else {
    assert.doesNotMatch(seen.words, world.more?.foundingMember ? /ผู้ก่อตั้ง|ที่นั่ง|คนแรก/u : /ผู้ก่อตั้ง|ที่นั่ง|คนแรก|ครึ่งราคา/u, "no word of the campaign, " + at);
  }
  const years = [599, 990].flatMap((month) => [month * 10, month * 5]).map((sum) => "฿" + sum.toLocaleString("en-US"));
  assert.deepEqual(seen.sums.filter((sum) => years.includes(sum)), [], "no sum for a year on the page, " + at);
  assert.doesNotMatch(seen.ours, /undefined|NaN|\[object|—|\p{Extended_Pictographic}/u, at);
}
async function shoot({ page, world }: Visit, name: string) {
  if (!shots) return;
  const [width, height] = world.size;
  const file = (part: string) => path.join(shots, name + "-" + width + part + ".png") as `${string}.png`;
  await page.screenshot({ path: file("") });
  const full = await page.evaluate(() => { const view = document.querySelector(".pr-view"); return view ? view.scrollHeight + innerHeight - view.clientHeight : 0; });
  if (!full || (width !== 1440 && width !== 390) || await page.$("dialog[open]")) return;
  await page.setViewport({ width, height: full });
  // The letters and the hall belong to the height of the window: they keep it.
  await page.addStyleTag({ content: ".pk{--pk-u:min(100vw / 1440, " + Math.max(height, 600) + "px / 900)!important}" });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.screenshot({ path: file("-full") });
}

const states: Record<string, Pick<World, "me" | "more" | "credits"> & { then?: (page: Page) => Promise<unknown>; words?: string[]; sizes?: (typeof DESKTOP | typeof PHONE | typeof SMALL | typeof LAPTOP | typeof TABLET)[] }> = {
  "pricing": { me: "trial", words: ["เหลือ 72 จาก 100 ที่นั่ง", "เหลือ 15 นาที", "เฉลี่ย/เดือน", "จ่ายปีละครั้ง"], sizes: [DESKTOP, PHONE, SMALL, LAPTOP, TABLET] },
  "pricing-month": { me: "trial", then: (page) => page.click(".pr-tog input[value=monthly]"), words: ["฿599", "฿990", "จ่ายเดือนละครั้ง"] },
  "pricing-last-day": { me: "lastDay", words: ["ทดลองเหลือไม่ถึง 2 วัน", "จ่ายด้วย PromptPay วันที่เหลือไม่หาย", "จ่ายด้วยบัตรเริ่มรอบใหม่ทันที"] },
  "pricing-member": { me: "cashPro", more: { foundingMember: true }, words: ["฿499", "ลดครึ่งราคา"] },
  "pricing-member-monthly": { me: "pro", more: { foundingMember: true }, words: ["฿499", "฿825"] },
  "pricing-ended": { me: "ended", words: ["ทดลองครบ 7 วันแล้ว", "5 นาที"], sizes: [DESKTOP, PHONE, SMALL] },
  "pricing-used": { me: "used", words: ["ใช้ครบ 5 นาทีแล้ว"] },
  "pricing-pro": { me: "pro", words: ["แผนของคุณตอนนี้", "จ่ายเดือนละ ฿599", "เปลี่ยนเป็นรายปี", "จัดการแผนและเครดิต"] },
  "pricing-year": { me: "year", more: { initialFounding: over }, words: ["แผนปัจจุบัน", "จัดการแผน"] },
  "pricing-pastdue": { me: "pastDue", words: ["ต่ออายุ Pro"] },
  "pricing-cash": { me: "cash", words: ["ต่ออายุ Business"] },
  "pricing-soldout": { me: "trial", more: { initialFounding: over }, words: ["฿499", "฿825", "ฟรี 2 เดือน"].slice(0, 2), sizes: [DESKTOP, PHONE, SMALL, LAPTOP] },
  "pricing-nobody": { me: "nobody", words: ["ทดลองฟรี 7 วัน"] },
  "pricing-silent": { me: "silent", words: ["ดูแผนของคุณไม่ได้ตอนนี้"] },
  "pricing-grant": { me: "cash", more: { expiringGrant: { plan: "BUSINESS", daysLeft: 6, expiresAt: inDays(6), canConvertCardImmediately: true } }, words: ["ต่อสิทธิ์ต่อเนื่อง"] },
  "pricing-cancelled": { me: "ended", more: { ...byMonth, paymentResult: "cancelled", cancelReturn: { plan: "PRO", period: "annual", method: "card" } }, words: ["จ่ายด้วย PromptPay", "เริ่มรายเดือน ฿599"] },
  "pricing-recovery": { me: "ended", more: { acquisitionSource: "checkout_recovery", preferredPeriod: "annual" }, words: ["เริ่มรายเดือน"] },
  "pricing-success": { me: "pro", more: { paymentResult: "success" }, words: ["จ่ายเงินสำเร็จ"] },
  "pricing-long": { me: "nobody", more: { initialPlans: longPlans }, words: ["ความสามารถข้อที่ 24"], sizes: [DESKTOP, PHONE, SMALL] },
  "pricing-credits": { me: "ended", credits: true, words: ["เครดิตไม่พอ เติมได้"] },
};
for (const [name, state] of Object.entries(states)) for (const size of state.sizes ?? [DESKTOP, PHONE]) {
  checks.push([name + " " + size.join("x"), async (browser) => {
    const seen = await visit(browser, { ...state, look: "poster", size });
    await state.then?.(seen.page);
    await seen.page.evaluate(() => Promise.all(Array.from(document.querySelectorAll<HTMLImageElement>(".pk-logo img"), (img) => img.decode())));
    for (const words of state.words ?? []) await until(seen.page, words, ".pr");
    const problem = await looksRight(seen, name).then(() => null, (error: unknown) => error);
    await shoot(seen, name);
    if (problem) throw problem;
    await seen.end();
  }]);
}

// ── The same requests as the old look ──────────────────────────────────────

const refused = () => ({ status: 400, body: { error: "ลองใหม่อีกครั้ง" } });
const paying = (asked: Asked[]) => asked.filter(({ address }) => address.startsWith("POST"));
const events = (page: Page) => page.evaluate(() => ((window as unknown as { __events?: [string, unknown][] }).__events ?? []).filter(([name]) => name.includes("cta") || name.includes("checkout")));
type Choice = { plan: "PRO" | "BUSINESS"; period: "monthly" | "annual"; way: "card" | "promptpay" };
const CHOICES: Choice[] = (["annual", "monthly"] as const).flatMap((period) => (["PRO", "BUSINESS"] as const).flatMap((plan) => (["card", "promptpay"] as const).map((way) => ({ plan, period, way }))));
const seatOf = (plan: Choice["plan"]) => "#plan-" + plan.toLowerCase();

/** What is sent for a choice, or null when the page does not sell it. */
async function sends({ page, asked, world }: Visit, { plan, period, way }: Choice): Promise<unknown> {
  const before = paying(asked).length;
  let pressed: boolean;
  if (world.look === "poster") {
    await page.click(`.pr-tog input[value=${period}]`);
    const opens = await page.$(`${seatOf(plan)} button.pr-go`);
    if (!opens) return null;
    await opens.click();
    await page.waitForSelector("[data-testid=pay-dialog]");
    pressed = await page.evaluate((which) => {
      const button = document.querySelector<HTMLButtonElement>(`.pr-pay [data-way=${which}]`);
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }, way);
  } else {
    const click = (where: string, words: string) => page.evaluate((root, find) => {
      const button = [...document.querySelectorAll<HTMLElement>(root + " button")].find((node) => node.textContent!.trim().startsWith(find));
      button?.click();
      return !!button;
    }, where, words);
    assert.ok(await click("#root", period === "annual" ? "รายปี" : "รายเดือน"));
    const chosen = await click("#root", way === "card" ? "บัตร ·" : "PromptPay ·");
    // A month by card has no row of ways while PromptPay is not offered.
    pressed = (chosen || (period === "monthly" && way === "card")) && await click(seatOf(plan), "");
  }
  if (pressed) {
    for (let i = 0; i < 400 && paying(asked).length === before; i += 1) await new Promise((done) => setTimeout(done, 10));
    assert.equal(paying(asked).length, before + 1, "one press, one request: " + JSON.stringify({ plan, period, way }));
    if (world.look === "poster") await until(page, "ลองใหม่อีกครั้ง", ".pr-pay [role=alert]");
    else await page.waitForFunction(() => !document.querySelector(".animate-spin"));
  }
  if (world.look === "poster") {
    await page.click(".cr-sh-close");
    await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  }
  return pressed ? paying(asked).at(-1) : null;
}

const variants: Record<string, Partial<PricingProps>> = {
  campaign: {}, "without the campaign": { initialFounding: over, acquisitionSource: "hero_script_result" }, "a month by PromptPay": byMonth,
  "a member of the campaign": { foundingMember: true, initialFounding: over, ...byMonth },
};
let sold = 0;
// The last day of a trial buys as every day of it.
for (const me of (Object.keys(accounts) as (keyof typeof accounts)[]).filter((key) => key !== "lastDay")) for (const [name, more] of Object.entries(variants)) {
  checks.push([`requests of ${me}, ${name}`, async (browser) => {
    const inLook = async (look: "classic" | "poster") => {
      const seen = await visit(browser, { me, look, more, size: DESKTOP, answer: refused });
      const all: Record<string, unknown> = {};
      for (const choice of CHOICES) all[Object.values(choice).join(" ")] = await sends(seen, choice);
      const counted = await events(seen.page);
      await seen.end();
      return { all, counted };
    };
    // One after the other: a page behind another one gets no pictures to draw.
    const [old, now] = [await inLook("classic"), await inLook("poster")];
    assert.deepEqual(now.all, old.all);
    assert.deepEqual(now.counted, old.counted, "what is counted");
    // Both looks share the code that sends, so what is sent stands here too.
    for (const { plan, period, way } of CHOICES) {
      const sent = now.all[[plan, period, way].join(" ")] as Asked | null;
      if (sent) assert.deepEqual(sent, sent.address.endsWith("/founding-annual") ? { address: "POST /api/payments/founding-annual", body: { plan } } : { address: "POST /api/payments/checkout", body: { plan, period, method: way } });
    }
    sold += Object.values(now.all).filter(Boolean).length;
  }]);
}

const bothSend = (name: string, world: Omit<World, "look" | "size">, act: (seen: Visit, poster: boolean) => Promise<void>, count: number, exactly?: Body[]) => {
  checks.push([name, async (browser) => {
    const inLook = async (look: "classic" | "poster") => {
      const seen = await visit(browser, { size: DESKTOP, ...world, look });
      await act(seen, look === "poster");
      for (let i = 0; i < 400 && paying(seen.asked).length < count; i += 1) await new Promise((done) => setTimeout(done, 10));
      const result = { sent: paying(seen.asked), counted: await events(seen.page) };
      await seen.end();
      return result;
    };
    const [old, now] = [await inLook("classic"), await inLook("poster")];
    assert.equal(now.sent.length, count);
    assert.deepEqual(now, old);
    if (exactly) assert.deepEqual(now.sent.map(({ body }) => body), exactly);
  }]);
};
const cancelled = { ...byMonth, paymentResult: "cancelled" };
bothSend("back from the card, PromptPay for a year", { me: "ended", answer: refused, more: { ...cancelled, cancelReturn: { plan: "BUSINESS", period: "annual", method: "card" } } },
  ({ page }, poster) => press(page, poster ? ".pr-note button" : "button", "PromptPay"), 1);
bothSend("back from the card, a month instead", { me: "ended", answer: refused, more: { ...cancelled, cancelReturn: { plan: "PRO", period: "annual", method: "card" } } },
  ({ page }) => page.click("[data-testid=cancel-return-monthly-fallback]"), 1);
bothSend("back from the card, a month by PromptPay", { me: "ended", answer: refused, more: { ...cancelled, cancelReturn: { plan: "PRO", period: "monthly", method: "card" } } },
  ({ page }, poster) => press(page, poster ? ".pr-note button" : "button", "PromptPay"), 1);
bothSend("back without knowing from where", { me: "ended", answer: refused, more: { paymentResult: "cancelled" } },
  ({ page }) => page.click("[data-testid=cancel-return-monthly-fallback]"), 1);
bothSend("the link of a reminder", { me: "ended", answer: refused, more: { acquisitionSource: "checkout_recovery", preferredPeriod: "annual" } },
  ({ page }, poster) => press(page, poster ? "[data-testid=checkout-recovery-fallback-banner] button" : "[data-testid=checkout-recovery-fallback-banner] button", "PromptPay"), 1);

const discount = (percentOff: number | null) => (address: string, body: Body) => address.endsWith("/validate") ? { body: { code: body.code, type: "DISCOUNT", percentOff } } : refused();
for (const percent of [20, null]) {
  bothSend(`a code of ${percent}`, { me: "ended", answer: discount(percent) }, async (seen, poster) => {
    const { page } = seen;
    await press(page, "button", "มีโค้ดส่วนลด");
    const field = poster ? ".pr-code input" : "input[placeholder=กรอกโค้ดส่วนลด]";
    await page.waitForSelector(field);
    await page.type(field, "winter");
    await page.keyboard.press("Enter");
    await until(page, "WINTER", "p, div");
    if (poster) {
      await page.waitForSelector(".pr.pr-out");
      assert.equal(await page.$(".cn-sunny, .cn-save, .pr-sun"), null, "a code takes the place of the founding price");
      await shoot({ ...seen, world: { ...seen.world } }, `pricing-code-${percent}`);
      await page.setViewport({ width: 1440, height: 900 });
    }
    await sends(seen, { plan: "PRO", period: "annual", way: "promptpay" });
    await sends(seen, { plan: "BUSINESS", period: "annual", way: "card" });
  }, 3, [{ code: "WINTER" }, { plan: "PRO", period: "annual", method: "promptpay", couponCode: "WINTER" }, { plan: "BUSINESS", period: "annual", method: "card", couponCode: "WINTER" }]);
}

// ── What only the new look has ─────────────────────────────────────────────

for (const size of [DESKTOP, PHONE]) checks.push([`the payment window ${size[0]}`, async (browser) => {
  const seen = await visit(browser, { me: "trial", look: "poster", size, more: byMonth });
  const { page, asked } = seen;
  // Only with keys.
  await page.focus("#plan-pro .pr-go");
  await page.keyboard.press("Enter");
  await page.waitForSelector("[data-testid=pay-dialog]");
  const focus = () => page.evaluate(() => document.activeElement?.getAttribute("data-way") ?? document.activeElement?.className);
  assert.equal(await focus(), "promptpay", "the focus goes to the way that is chosen already");
  const words = await page.$eval("[data-testid=pay-dialog]", (node) => node.textContent!);
  assert.match(words, /จ่าย ฿2,995 สำหรับ 1 ปี/u);
  assert.match(words, /ต่ออัตโนมัติ/u);
  assert.match(words, /วันทดลอง/u);
  assert.doesNotMatch(words, /ปีหน้า|ปีถัดไป|ตลอดไป|ปีต่อไป/u, "nothing is promised about the next year");
  const fits = await page.evaluate(() => [...document.querySelectorAll(".pr-pay-way > span, .pr-sum, .cr-sh-paper")].every((node) => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight; }));
  assert.ok(fits, "the whole window is in sight");
  await shoot(seen, "pricing-pay");
  const inside: unknown[] = [];
  for (let i = 0; i < 4; i += 1) { await page.keyboard.press("Tab"); inside.push(await page.evaluate(() => !!document.activeElement?.closest("dialog"))); }
  assert.ok(inside.every(Boolean), "Tab stays in the window");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  assert.match(String(await focus()), /pr-go/, "the focus comes back to the button");
  // A month: PromptPay holds for 30 days, and the sum is that of a month.
  await page.click(".pr-tog input[value=monthly]");
  await page.click("#plan-business .pr-go");
  await until(page, "จ่าย ฿990 ต่อเดือน", ".pr-sum");
  await until(page, "ใช้ได้ 30 วัน", ".pr-pay");
  assert.equal(await focus(), "card");
  await shoot(seen, "pricing-pay-month");
  // However often it is pressed: one request, then the page of the payment.
  await page.evaluate(() => { const card = document.querySelector<HTMLElement>("[data-way=card]")!; card.click(); card.click(); });
  await page.evaluate(() => document.querySelector<HTMLElement>("[data-way=card]")?.click()).catch(() => {});
  for (let i = 0; i < 400 && !seen.left(); i += 1) await new Promise((done) => setTimeout(done, 10));
  assert.equal(seen.left(), PAY);
  assert.deepEqual(paying(asked), [{ address: "POST /api/payments/checkout", body: { plan: "BUSINESS", period: "monthly", method: "card" } }]);
  await seen.end();
}]);

checks.push(["the founding year from a month", async (browser) => {
  const seen = await visit(browser, { me: "pro", look: "poster", size: PHONE });
  await seen.page.click("#plan-pro .pr-go");
  await until(seen.page, "หน้าถัดไปจะบอกยอดที่ต้องจ่ายจริงก่อนยืนยัน", ".pr-pay");
  assert.equal(await seen.page.$eval("[data-way=promptpay]", (node) => (node as HTMLButtonElement).disabled), true);
  await until(seen.page, "PromptPay รายปีเริ่มได้หลังสมาชิกรายเดือนสิ้นสุด", "[data-way=promptpay]");
  await shoot(seen, "pricing-pay-founding-year");
  await seen.page.click("[data-way=card]");
  for (let i = 0; i < 400 && !seen.left(); i += 1) await new Promise((done) => setTimeout(done, 10));
  assert.deepEqual(paying(seen.asked), [{ address: "POST /api/payments/founding-annual", body: { plan: "PRO" } }]);
  await seen.end();
}]);

checks.push(["paying cannot begin", async (browser) => {
  const seen = await visit(browser, { me: "trial", look: "poster", size: PHONE, answer: () => "cut" });
  await seen.page.click("#plan-pro .pr-go");
  await seen.page.waitForSelector("[data-way=promptpay]");
  await seen.page.click("[data-way=promptpay]");
  await until(seen.page, "เชื่อมต่อระบบชำระเงินไม่ได้", ".pr-pay [role=alert]");
  await shoot(seen, "pricing-pay-failed");
  await seen.page.click("[data-way=card]");
  for (let i = 0; i < 400 && paying(seen.asked).length < 2; i += 1) await new Promise((done) => setTimeout(done, 10));
  assert.equal(paying(seen.asked).length, 2, "it can be tried again");
  await seen.end();
}]);

checks.push(["the last day of the trial", async (browser) => {
  // A card is charged at once then: the window promises the days only for PromptPay.
  const seen = await visit(browser, { me: "lastDay", look: "poster", size: PHONE });
  const words = () => seen.page.$eval("[data-testid=pay-dialog]", (node) => node.textContent!);
  await seen.page.click("#plan-pro .pr-go");
  await seen.page.waitForSelector("[data-testid=pay-dialog]");
  assert.match(await words(), /จ่ายด้วย PromptPay วันที่เหลือไม่หาย จ่ายด้วยบัตรเริ่มรอบใหม่ทันที/u);
  assert.doesNotMatch(await words(), /ไม่เสียวันทดลอง/u);
  await shoot(seen, "pricing-pay-last-day");
  await seen.page.click(".cr-sh-close");
  await seen.page.click(".pr-tog input[value=monthly]");
  await seen.page.click("#plan-pro .pr-go");
  await seen.page.waitForSelector("[data-testid=pay-dialog]");
  assert.match(await words(), /ทดลองเหลือไม่ถึง 2 วัน จ่ายด้วยบัตรเริ่มรอบใหม่ทันที/u);
  assert.doesNotMatch(await words(), /ไม่หาย|ไม่เสียวันทดลอง/u, "a month is sold by card only");
  await seen.end();
}]);

checks.push(["a member while the campaign runs", async (browser) => {
  const seen = await visit(browser, { me: "pro", look: "poster", size: DESKTOP, more: { foundingMember: true } });
  // The server gives a member no second seat, so the change to the founding year is not offered.
  assert.equal(await seen.page.$("button.pr-go"), null);
  assert.doesNotMatch(await seen.page.$eval("#plan-pro", (node) => node.textContent!), /เปลี่ยนเป็นรายปี/u);
  await seen.end();
}]);

checks.push(["closing the window stops the trip", async (browser) => {
  const seen = await visit(browser, { me: "trial", look: "poster", size: PHONE, answer: () => ({ body: { url: PAY }, after: 700 }) });
  await seen.page.click("#plan-pro .pr-go");
  await seen.page.waitForSelector("[data-way=card]");
  await seen.page.click("[data-way=card]");
  await until(seen.page, "กำลังเปิดหน้าจ่ายเงิน", ".pr-pay [role=status]");
  await seen.page.click(".cr-sh-close");
  await new Promise((done) => setTimeout(done, 1400));
  assert.equal(seen.left(), null, "nobody is taken away after closing");
  assert.match(String(await seen.page.evaluate(() => document.activeElement?.className)), /pr-go/, "the focus comes back to the button");
  assert.equal(await seen.page.$eval(".pr-say[role=alert]", (node) => node.textContent), "");
  await seen.page.click("#plan-pro .pr-go");
  await seen.page.waitForSelector("[data-way=card]");
  await seen.page.click("[data-way=card]");
  for (let i = 0; i < 400 && !seen.left(); i += 1) await new Promise((done) => setTimeout(done, 10));
  assert.equal(seen.left(), PAY, "and it can be tried again");
  await seen.end();
}]);

checks.push(["the payment page does not open", async (browser) => {
  const seen = await visit(browser, { me: "trial", look: "poster", size: PHONE, answer: () => ({ body: { url: NOWHERE } }) });
  const works = (selector: string) => seen.page.waitForFunction((find: string) => { const node = document.querySelector<HTMLButtonElement>(find); return !!node && !node.disabled && node.getAttribute("aria-disabled") !== "true"; }, { timeout: 15_000 }, selector);
  await seen.page.click("#plan-pro .pr-go");
  await seen.page.waitForSelector("[data-way=card]");
  await seen.page.click("[data-way=card]");
  await until(seen.page, "กำลังเปิดหน้าจ่ายเงิน", ".pr-pay [role=status]");
  await works("[data-way=card]");
  await seen.page.click("[data-way=card]");
  await until(seen.page, "กำลังเปิดหน้าจ่ายเงิน", ".pr-pay [role=status]");
  await seen.page.click(".cr-sh-close");
  await works("#plan-pro .pr-go");
  await seen.end();
}]);

checks.push(["a slow payment page, closed late", async (browser) => {
  const seen = await visit(browser, { me: "trial", look: "poster", size: PHONE, answer: () => ({ body: { url: SLOW } }) });
  await seen.page.click("#plan-pro .pr-go");
  await seen.page.waitForSelector("[data-way=card]");
  // After ten seconds the buttons work again, and closing still stops the trip. The page does it by itself: nothing
  // from outside gets into a page that is on its way to another one.
  await seen.page.evaluate(() => {
    let waited = false;
    const watch = setInterval(() => {
      const busy = document.querySelector("[data-way=card]")!.hasAttribute("aria-disabled");
      if (waited && !busy) { clearInterval(watch); document.title = "closed"; document.querySelector<HTMLElement>(".cr-sh-close")!.click(); }
      waited ||= busy;
    }, 50);
    document.querySelector<HTMLElement>("[data-way=card]")!.click();
  });
  await new Promise((done) => setTimeout(done, 15_000));
  assert.deepEqual(await seen.page.evaluate(() => [location.pathname, document.title]), ["/pricing", "closed"]);
  await seen.end();
}]);

checks.push(["one trip at a time", async (browser) => {
  const seen = await visit(browser, { me: "ended", look: "poster", size: DESKTOP, answer: () => ({ body: { url: PAY }, after: 400 }), more: { paymentResult: "cancelled", cancelReturn: { plan: "PRO", period: "annual", method: "card" } } });
  await seen.page.evaluate(() => { for (const button of document.querySelectorAll<HTMLElement>(".pr-note button")) { button.click(); button.click(); } });
  await until(seen.page, "กำลังเปิดหน้าจ่ายเงิน", ".pr-say[role=status]");
  assert.equal(await seen.page.$eval("#plan-pro .pr-go", (node) => node.getAttribute("aria-disabled")), "true");
  await seen.page.click("#plan-pro .pr-go");
  assert.equal(await seen.page.$("dialog[open]"), null);
  for (let i = 0; i < 400 && !seen.left(); i += 1) await new Promise((done) => setTimeout(done, 10));
  assert.equal(paying(seen.asked).length, 1);
  await seen.end();
}]);

checks.push(["the sum to the satang", async (browser) => {
  const seen = await visit(browser, { me: "ended", look: "poster", size: DESKTOP, answer: discount(20) });
  await press(seen.page, "button", "มีโค้ดส่วนลด");
  await seen.page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
  await seen.page.keyboard.type("winter");
  await seen.page.keyboard.press("Enter");
  await until(seen.page, "WINTER", "p");
  await seen.page.click(".pr-tog input[value=monthly]");
  await seen.page.click("#plan-pro .pr-go");
  await until(seen.page, "จ่าย ฿479.20 ครั้งนี้", ".pr-sum");
  await seen.end();
}]);

checks.push(["nobody is signed in", async (browser) => {
  const seen = await visit(browser, { me: "nobody", look: "poster", size: DESKTOP });
  await seen.page.click("#plan-business .pr-go");
  await seen.page.waitForFunction(() => location.pathname === "/register");
  assert.deepEqual(paying(seen.asked), []);
  await seen.end();
}]);

for (const size of [DESKTOP, PHONE, SMALL]) {
  checks.push([`guest pricing ${size.join("x")}`, async (browser) => {
    const more = { guest: true, paymentResult: "cancelled", cancelReturn: { plan: "PRO", period: "annual", method: "card" } } as const;
    const html = await serverSays(more, true);
    assert.match(html, /<h1/);
    assert.match(html, /id="plan-pro"/);
    assert.match(html, /฿250/);
    const seen = await visit(browser, { me: "nobody", look: "poster", size, more, credits: true });
    const { page, asked } = seen;
    await looksRight(seen, "guest pricing");
    assert.equal(await page.$(".pr-notes, .pr-credits, .pr-me, .pk-nav, [data-classic-frame]"), null);
    assert.equal(await page.$eval("#plan-free a", (link) => link.getAttribute("href")), "/register");
    assert.equal(await page.$eval(".pr-guest nav a:last-child", (link) => link.getAttribute("href")), "/login?redirect_url=%2Fpricing%3Fperiod%3Dannual");
    await shoot(seen, "guest-pricing");
    await page.click(".pr-tog input[value=monthly]");
    await page.click("#plan-business .pr-go");
    await page.waitForFunction(() => location.pathname === "/login");
    assert.equal(new URL(page.url()).searchParams.get("redirect_url"), "/pricing?period=monthly#plan-business");
    assert.deepEqual(asked, [], "a public visitor made no account or billing requests");
    await seen.end();
  }]);
}

checks.push(["the account does not answer", async (browser) => {
  const seen = await visit(browser, { me: "silent", look: "poster", size: DESKTOP });
  await until(seen.page, "ลองอีกครั้ง", ".pr-note button");
  assert.equal(await seen.page.$eval("#plan-pro .pr-go", (node) => (node as HTMLButtonElement).disabled), true, "nothing is sold to an unknown account");
  seen.world.me = "ended";
  await press(seen.page, ".pr-note button", "ลองอีกครั้ง");
  await seen.page.waitForSelector("#plan-pro .pr-go:not(:disabled)");
  await seen.end();
}]);

checks.push(["codes", async (browser) => {
  let grant = false;
  const seen = await visit(browser, { me: "ended", look: "poster", size: PHONE, answer: (address, body) => !grant ? { status: 404, body: { error: "ไม่พบโค้ดนี้" } }
    : address.endsWith("/validate") ? { body: { code: body.code, type: "GRANT", percentOff: null } } : { body: { message: "ได้ Pro 30 วัน" } } });
  await press(seen.page, "button", "มีโค้ดส่วนลด");
  await seen.page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
  await seen.page.keyboard.type("nope");
  await seen.page.keyboard.press("Enter");
  await until(seen.page, "ไม่พบโค้ดนี้", ".pr-code [role=alert]");
  grant = true;
  await Promise.all([seen.page.waitForNavigation(), press(seen.page, ".pr-code button", "ใช้โค้ด")]);
  assert.deepEqual(paying(seen.asked).map(({ address, body }) => [address, body]), [
    ["POST /api/coupons/validate", { code: "NOPE" }], ["POST /api/coupons/validate", { code: "NOPE" }], ["POST /api/coupons/redeem", { code: "NOPE" }],
  ]);
  await seen.end();
}]);

checks.push(["an address with a plan, and no movement for who asks for none", async (browser) => {
  const seen = await visit(browser, { me: "trial", look: "poster", size: PHONE, hash: "#plan-business", still: true });
  await seen.page.waitForFunction(() => { const box = document.querySelector("#plan-business")!.getBoundingClientRect(); return box.top >= 0 && box.top < innerHeight / 2; });
  // globals.css turns every transition into one of a hundredth of a millisecond: those of the first drawing end at once.
  await seen.page.waitForFunction(() => !document.querySelector(".pr")!.getAnimations({ subtree: true }).some((move) => move.playState === "running"), { timeout: 3000, polling: 100 });
  assert.equal(seen.asked.filter(({ address }) => address === "/api/user/me").length <= 2, true, "the account is asked by the frame and by the page, not more");
  await seen.end();
}]);

checks.push(["the old look has nothing of it", async (browser) => {
  const seen = await visit(browser, { me: "trial", look: "classic", size: DESKTOP });
  assert.equal(await seen.page.$(".pr, .pk, .cn-pic"), null);
  await seen.end();
}]);

// ── All of them, a few at a time ───────────────────────────────────────────

const failed: string[] = [];
try {
  const todo = checks.filter(([name]) => !only || only.test(name));
  const first = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
  browsers.push(first);
  blank = await first.newPage();
  await blank.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  await blank.setRequestInterception(true);
  blank.on("request", (request) => void request.respond(request.url().endsWith("/app.js") ? { contentType: "text/javascript", body: appJs } : { contentType: "text/html", body: studioHtml("") }));
  await blank.goto("http://studio.test/pricing", { waitUntil: "load" });
  const queue = [...todo];
  // A page in the back of a browser gets no pictures of its own: each worker has its own browser.
  await Promise.all(Array.from({ length: 5 }, async () => {
    const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"] });
    browsers.push(browser);
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [name, run] = next;
      try {
        await run(browser);
      } catch (error) {
        failed.push(name);
        console.error("FAIL " + name + "\n" + (error instanceof Error ? error.message.slice(0, 1500) : String(error)));
      }
    }
  }));
  assert.deepEqual(failed, []);
  const requests = (list: typeof checks) => list.filter(([name]) => name.startsWith("requests of ")).length;
  if (requests(todo) === requests(checks)) assert.ok(sold > 60, `${sold} ways to pay were pressed in both looks`);
  console.log(`verify-pricing-page-browser: OK, ${todo.length} checks, ${sold} payments compared`);
} finally {
  clearTimeout(patience);
  await Promise.all(browsers.map((browser) => browser.close()));
}
