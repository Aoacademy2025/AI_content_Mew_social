/**
 * The settings page of the new look in a real browser, from fixed answers: every state in every window size, every action
 * beside the same action on the old page (both must ask the server for the same), the address, the returns from Stripe,
 * and the keys: never shown, never erased by accident.
 * Run: npm run verify:settings-page-browser   (CLIP_SHOTS=<dir> says where the pictures go, CLIP_ONLY=<words> which checks run)
 */
import assert from "node:assert/strict";
import type { ElementHandle, Page } from "puppeteer";
import { build } from "esbuild";
import { everySize, land, lettering, measure, openHarness, PATIENCE_MS, shoot, sidewaysScroll, targets, type Answer, type OpenOptions, type Request } from "./clip-browser-harness.mts";

const PHONE = [390, 844] as const;
const LIVE = `export const CREDITS_LIVE = true;`;
const harness = await openHarness({
  frame: true,
  stubs: { "./credits-live": LIVE, "@/components/settings/credits-live": LIVE },
  view: `
    import { useLayoutEffect, useRef } from "react";
    import { hydrateRoot } from "react-dom/client";
    import { renderToString } from "react-dom/server.browser";
    import { Toaster } from "sonner";
    import SettingsPage from "./src/app/(dashboard)/settings/page";
    const { at, old } = window.__given.over.props;
    if (location.pathname === "/clip/sample-clip") history.replaceState(null, "", at);
    if (old) localStorage.setItem("studio-look-preference", "classic");
    // As the live site opens a page: the shared HTML of the server first, which is the old look's, taken over by the browser.
    function Hydrated() {
      const place = useRef(null);
      useLayoutEffect(() => {
        if (place.current.childElementCount) return;
        const page = <SettingsPage />;
        place.current.innerHTML = renderToString(page);
        hydrateRoot(place.current, page, { onRecoverableError: (error) => console.error("hydration: " + error) });
      }, []);
      return <div ref={place} data-clip-page="settings" style={{ display: "contents" }} />;
    }
    const View = () => location.pathname === "/settings"
      ? <><Hydrated /><Toaster /></>
      : <p id="elsewhere">another page</p>;`,
});
const { check, finish } = harness;

// ── The server ─────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
/** The last letters of a kept key, as the server tells them. They have no business on the page. */
const LAST4 = "Zq9x";
const kept = { set: true, last4: LAST4 };
const none = { set: false, last4: null };

const PRO: Row = {
  id: "person-1", role: "USER", name: "Fixture Person", email: "person@example.com", plan: "PRO", effectivePlan: "PRO", hasStripeSubscription: true,
  subStatus: "active", billingPeriod: "monthly", cancelAtPeriodEnd: false, cancelAt: null, trialEndsAt: null, newLookAvailable: true,
};
const FREE: Row = { ...PRO, plan: "FREE", effectivePlan: "FREE", hasStripeSubscription: false, subStatus: null, billingPeriod: null };
const TRIAL: Row = { ...PRO, hasStripeSubscription: false, subStatus: null, billingPeriod: null, trialEndsAt: inDays(4) };
const ENDING: Row = { ...PRO, cancelAt: inDays(12) };
const WALLET: Row = {
  total: 640, granted: 90, promotional: 0, purchased: 550, reserved: 12, live: true, plan: "PRO", effectivePlan: "PRO", canUsePaidFeatures: true, grantedResetAt: inDays(-10),
  recentLedger: [
    { id: "l1", delta: -12, balanceAfter: 640, label: "สร้างรูป AI ประกอบคลิป", createdAt: inDays(-1) },
    { id: "l2", delta: 550, balanceAfter: 652, label: "เติมเครดิต", createdAt: inDays(-3) },
  ],
};
const FREE_WALLET: Row = { ...WALLET, total: 0, granted: 0, purchased: 0, reserved: 0, plan: "FREE", effectivePlan: "FREE", canUsePaidFeatures: false, recentLedger: [] };
const left = (used: number, limit: number): Row => ({ plan: "PRO", used: 3, limit: 100, remaining: 97, resetAt: inDays(11), minutes: { used, limit, remaining: limit - used } });
const paid = (id: string, days: number, more: Row = {}): Row => ({ id, plan: "PRO", amount: 59900, currency: "thb", status: "PAID", periodDays: 30, createdAt: inDays(-days), paidAt: inDays(-days), kind: "renewal", creditsGranted: null, ...more });
const HISTORY = [
  paid("pay-1", 2), paid("pay-2", 5, { amount: 49900, kind: "credits", creditsGranted: 550 }), paid("pay-3", 9, { status: "PENDING", kind: "plan" }), paid("pay-4", 32),
  paid("pay-5", 62), paid("pay-6", 92, { status: "FAILED" }), paid("pay-7", 122), paid("pay-8", 152, { status: "REFUNDED" }),
];

type World = {
  me?: Row | null;
  usage?: Row | null;
  wallet?: Row | null;
  history?: Row[] | null;
  keys?: Record<string, Row> | null;
  status?: Row;
  founding?: Row;
  /** Answers of this check, before all others. */
  own?: (request: Request) => Answer | Promise<Answer> | undefined;
};
const broken: Answer = { status: 500, body: { error: "fixture" } };
const some = (value: unknown): Answer => (value === null ? broken : { body: value });
/** Everything that pays leads here: this server stands in for Stripe. */
const PAY = "/pay/stripe";

const answerOf = (world: World) => async (request: Request): Promise<Answer> => {
  const own = await world.own?.(request);
  if (own !== undefined) return own;
  const { method, path, body } = request;
  if (method === "GET") {
    if (path === "/api/user/me") return some(world.me === undefined ? PRO : world.me);
    if (path === "/api/videos/usage") return some(world.usage === undefined ? left(18, 80) : world.usage);
    if (path === "/api/credits/balance") return some(world.wallet === undefined ? WALLET : world.wallet);
    if (path === "/api/payments/history") return some(world.history === undefined ? HISTORY : world.history);
    if (path === "/api/user/api-keys") return some(world.keys === undefined ? { elevenlabsKey: kept, heygenKey: none, pexelsKey: none, pixabayKey: none, geminiKey: none } : world.keys);
    if (path === "/api/user/api-keys/status") return { body: world.status ?? { managed: true, managedStock: true } };
    if (path === "/api/user/video-settings") return { body: { elevenlabsModel: "v3" } };
    if (path === "/api/user/avatar") return { body: { avatar: null } };
    if (path === "/api/founding/status") return { body: world.founding ?? { active: false, remaining: 0 } };
    return null;
  }
  if (/^\/api\/payments\/(portal|switch-annual|resume|credits)$/.test(path)) return { body: { url: PAY } };
  if (path === "/api/coupons/validate") return { body: { type: "GRANT" } };
  if (path === "/api/coupons/redeem") return { body: { message: "ใช้คูปองแล้ว" } };
  if (path === "/api/user/test-key") return { body: { ok: true, message: `ใช้ได้ (${(body as Row).keyType})` } };
  return path.startsWith("/api/") ? { body: { ok: true } } : null;
};

type Look = { at?: string; old?: boolean };
async function open(world: World = {}, { at = "/settings", old, ...options }: Look & OpenOptions = {}) {
  const clip = await harness.open("ready", { ...options, answer: answerOf(world), props: { at, old: old === true } });
  const { page, requests } = clip;
  await page.waitForSelector(old ? "[data-clip-page] h1" : ".se-main h2");
  await land(page);
  return {
    ...clip,
    /** What was asked of the server to change something, in order. */
    sent: () => requests.filter(({ method }) => method !== "GET").map(({ method, path, body }) => [method, path, body]),
    asked: (path: string) => requests.filter((one) => one.path === path && one.method === "GET").length,
  };
}

// ── Looking at the page ────────────────────────────────────────────────────

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function becomes<T>(read: () => Promise<T> | T, wanted: T) {
  const end = Date.now() + PATIENCE_MS / 4;
  for (;;) {
    // While the browser goes to another page nothing can be read.
    try { return assert.deepEqual(await read(), wanted); } catch (error) { if (Date.now() > end) throw error; }
    await wait(50);
  }
}
const words = (page: Page) => page.evaluate(() => (document.querySelector<HTMLElement>("[data-clip-page]")?.innerText ?? "").replace(/\s+/g, " "));
const says = (page: Page, ...wanted: string[]) => becomes(async () => { const all = await words(page); return wanted.filter((one) => !all.includes(one)); }, []);
const saysNot = async (page: Page, ...wanted: string[]) => { const all = await words(page); assert.deepEqual(wanted.filter((one) => all.includes(one)), []); };
const focused = (page: Page) => page.evaluate(() => { const node = document.activeElement as HTMLElement | null; return node?.getAttribute("aria-label") ?? node?.innerText ?? ""; });
const place = (page: Page) => page.evaluate(() => location.pathname + location.search + location.hash);
const section = (page: Page) => page.$eval("#se-title", (node) => node.textContent);
const marked = (page: Page) => page.$$eval(".se-nav [aria-current]", (all) => all.map((node) => node.textContent));

async function find(page: Page, name: string, within = "[data-clip-page]"): Promise<ElementHandle<HTMLElement>> {
  const found = await page.waitForFunction(([wanted, root]) => [...document.querySelectorAll<HTMLElement>(`${root} :is(button, a, summary)`)]
    .find((node) => (node.innerText.replace(/\s+/g, " ").trim() === wanted || node.getAttribute("aria-label") === wanted) && !(node as HTMLButtonElement).disabled), { timeout: PATIENCE_MS / 4 }, [name, within] as const)
    .catch(() => assert.fail(`"${name}" is on the page and can be pressed`));
  return found.asElement() as ElementHandle<HTMLElement>;
}
/** With the mouse, in the middle, after bringing it into the window. */
async function press(page: Page, name: string, within?: string) {
  const node = await find(page, name, within);
  await node.evaluate((one) => one.scrollIntoView({ block: "center", behavior: "instant" }));
  await node.click();
}
async function type(page: Page, selector: string, text: string) {
  await page.waitForSelector(selector);
  await page.$eval(selector, (node) => { node.scrollIntoView({ block: "center", behavior: "instant" }); (node as HTMLInputElement).select(); });
  await page.focus(selector);
  await page.keyboard.type(text);
}
const LOOK = { mayScroll: ".se-nav" };
/** One main button at most, no violet, and no word of the workshop. */
async function calm(page: Page, main: number) {
  assert.equal(await page.$$eval("[data-clip-page] .pk-go", (all) => all.length), main, "main buttons");
  await saysNot(page, "เรนเดอร์", "B-roll", "Export", "Workspace", "Founding", "NaN", "undefined", "Invalid");
}

// ── Every state ────────────────────────────────────────────────────────────

const STATES: { name: string; world?: World; at?: string; main: number; has: string[]; not?: string[]; netErrors?: boolean; before?: (page: Page) => Promise<void> }[] = [
  { name: "billing-pro", main: 0, has: ["PRO", "เหลือ 62 นาที", "จาก 80 นาที", "เครดิต 640", "จัดการการสมัคร / วิธีชำระเงิน", "ยกเลิกการต่ออายุอัตโนมัติ", "จ่ายเป็นรายปี", "รหัสคูปอง", "ชำระต่อ", "ดูอีก 2 รายการ"] },
  { name: "billing-trial", world: { me: TRIAL, usage: left(13, 15), history: [] }, main: 1, has: ["ทดลองใช้ PRO", "ใช้ได้ถึงวันที่", "เหลือ 2 นาที", "ยังไม่มีประวัติการชำระเงิน"], not: ["ยกเลิกการต่ออายุ", "จัดการการสมัคร"] },
  { name: "billing-trial-over", world: { me: FREE, usage: left(5, 5), wallet: { ...FREE_WALLET, postTrialFree: true }, history: [] }, main: 1, has: ["ฟรี", "ช่วงทดลองจบแล้ว", "นาทีของรอบนี้หมดแล้ว", "ระหว่างนี้ใช้เครดิตทำคลิปต่อได้"] },
  { name: "billing-ending", world: { me: ENDING }, main: 0, has: ["แพ็ก PRO จะยกเลิกวันที่", "ใช้ PRO ต่อ"], not: ["ยกเลิกการต่ออายุอัตโนมัติ"] },
  { name: "billing-nothing-read", world: { usage: null, wallet: null, history: null }, main: 0, has: ["ยังอ่านจำนวนนาทีไม่ได้", "ยังอ่านประวัติการชำระเงินไม่ได้"], not: ["ยังไม่มีประวัติการชำระเงิน"], netErrors: true },
  { name: "credits-pro", at: "/settings?tab=billing#credits", main: 1, has: ["640 เครดิต", "320 รูป", "แถมเดือนนี้", "กันไว้", "550 เครดิต", "฿499", "จ่ายครั้งเดียว ไม่ตัดอัตโนมัติ", "สแกนจ่าย ฿499"], not: ["ไม่ปลดล็อกฟีเจอร์แผน PRO"], before: (page) => press(page, "ประวัติการใช้และเติมเครดิตล่าสุด (2)") },
  { name: "credits-free", world: { me: FREE, wallet: { ...FREE_WALLET, postTrialFree: true } }, at: "/settings#credits", main: 1, has: ["ยังไม่มีเครดิต", "สิทธิ์ทดลอง PRO สิ้นสุดแล้ว", "ไม่ปลดล็อกฟีเจอร์แผน PRO", "2 เครดิต = 1 นาที", "ไม่เกิน 2 นาทีและยังมีลายน้ำ", "อัปเกรดเป็น PRO", "ทำคลิปเกินโควต้าได้ประมาณ 275 นาที"], not: ["คลิปเกินโควต้าในอัตรา 2 เครดิต = 1 นาที สร้างรูป"] },
  { name: "credits-not-read", world: { wallet: null }, at: "/settings#credits", main: 0, has: ["ยังอ่านจำนวนเครดิตไม่ได้", "ลองใหม่"], netErrors: true },
  { name: "profile", at: "/settings?tab=profile", main: 1, has: ["ชื่อที่แสดง", "person@example.com", "เลือกรูปโปรไฟล์"] },
  { name: "keys-managed", at: "/settings?tab=api-keys", main: 1, has: ["พร้อมสร้างวิดีโอแล้ว", "ElevenLabs", "ตั้งแล้ว", "HeyGen", "ยังไม่ได้ตั้ง", "คลังวิดีโอของคุณเอง (ไม่บังคับ)"], not: ["Gemini API", "ผู้ดูแล"], before: async (page) => { await press(page, "ลบคีย์ ElevenLabs API Key"); await type(page, "#se-key-heygen", "typed-by-hand"); } },
  { name: "keys-own", world: { status: {}, keys: {}, me: { ...PRO, role: "ADMIN" } }, at: "/settings?tab=api-keys", main: 1, has: ["ยังขาด คีย์ Gemini และ คีย์ Pexels หรือ Pixabay", "เห็นเฉพาะผู้ดูแล"], before: async (page) => {
    assert.equal(await page.$eval(".se-guide", (guide) => guide.hasAttribute("open")), false);
    await press(page, "วิธีตั้งค่า Gemini ให้พร้อมใช้");
    await says(page, "Google Cloud Console", "Enable ที่ Generative Language API", "แบบเสียเงิน");
    await saysNot(page, "Error 403");
    await press(page, "แก้ปัญหาเมื่อเชื่อมต่อไม่ได้");
    await says(page, "Error 403");
    await press(page, "แก้ปัญหาเมื่อเชื่อมต่อไม่ได้");
  } },
  { name: "keys-not-read", world: { keys: null }, at: "/settings?tab=api-keys", main: 0, has: ["ยังอ่านไม่ได้ว่าตั้งคีย์อะไรไว้แล้ว"], not: ["ยังไม่ได้ตั้ง"], netErrors: true },
  { name: "mcp-free", world: { me: FREE }, at: "/settings?tab=mcp", main: 1, has: ["ใช้ได้กับแพ็กเกจ PRO และ BUSINESS", "ไปหน้าเชื่อมต่อ"] },
];
for (const state of STATES) {
  check(`${state.name} in every size`, async () => {
    const { page, close } = await open(state.world, { at: state.at, netErrors: state.netErrors });
    await says(page, ...state.has);
    await saysNot(page, ...state.not ?? []);
    await state.before?.(page);
    await calm(page, state.main);
    await everySize(page, state.name, LOOK);
    for (const [width, height] of [[1366, 600], [820, 1100], [360, 640]]) {
      await page.setViewport({ width, height });
      await land(page);
      assert.deepEqual([await sidewaysScroll(page, LOOK.mayScroll), await targets(page), await lettering(page)], [[], [], []], `${state.name} at ${width}x${height}`);
    }
    await close();
  });
}

check("an account that cannot be read is never called free", async () => {
  let works = false;
  const { page, close } = await open({ own: ({ path }) => path === "/api/user/me" && !works ? broken : undefined }, { netErrors: true });
  await says(page, "ยังอ่านข้อมูลบัญชีไม่ได้");
  await saysNot(page, "ฟรี", "ดูแพ็กเกจ");
  works = true;
  await press(page, "ลองใหม่");
  await says(page, "เหลือ 62 นาที", "PRO");
  await close();
});
check("while the answers are on their way", async () => {
  let go = () => {};
  const gate = new Promise<void>((resolve) => { go = resolve; });
  const { page, close } = await open({ own: async ({ path }) => { if (/usage|history|balance/.test(path)) await gate; return undefined as never; } });
  await says(page, "กำลังนับนาทีที่เหลือ", "กำลังหยิบรายการมาให้");
  await saysNot(page, "เหลือ 0", "หมดแล้ว", "ยังไม่มีประวัติ");
  await press(page, "เครดิต", ".se-nav");
  await says(page, "กำลังนับเครดิตของคุณ");
  await saysNot(page, "ยังไม่มีเครดิต");
  go();
  await says(page, "640 เครดิต");
  await close();
});

// ── The address ────────────────────────────────────────────────────────────

check("every address of today opens its section, and a press writes the address of today", async () => {
  const PLACES: [string, string][] = [
    ["/settings", "แพ็กและนาที"], ["/settings?tab=billing", "แพ็กและนาที"], ["/settings?tab=nothing", "แพ็กและนาที"], ["/settings#credits", "เครดิต"], ["/settings?tab=billing#credits", "เครดิต"],
    ["/settings?tab=profile", "โปรไฟล์"], ["/settings?tab=api-keys", "คีย์เชื่อมต่อ"], ["/settings?tab=mcp", "เชื่อมกับ Claude"], ["/settings?section=mcp", "เชื่อมกับ Claude"], ["/settings#mcp", "เชื่อมกับ Claude"],
  ];
  for (const [at, name] of PLACES) {
    const { page, close } = await open({}, { at });
    assert.deepEqual([await section(page), await marked(page), await place(page)], [name, [name], at], at);
    await close();
  }
  const { page, close } = await open();
  for (const [name, at] of [["เครดิต", "?tab=billing#credits"], ["โปรไฟล์", "?tab=profile"], ["คีย์เชื่อมต่อ", "?tab=api-keys"], ["เชื่อมกับ Claude", "?tab=mcp"], ["แพ็กและนาที", "?tab=billing"]]) {
    await press(page, name, ".se-nav");
    assert.deepEqual([await section(page), await place(page)], [name, `/settings${at}`]);
  }
  await page.evaluate(() => { location.hash = "#credits"; });
  await becomes(() => section(page), "เครดิต");
  await press(page, "เชื่อมกับ Claude", ".se-nav");
  await press(page, "ไปหน้าเชื่อมต่อ");
  assert.equal(await place(page), "/mcp");
  await close();
});
check("to the plans, with where it came from, and back to the work", async () => {
  for (const [me, name, to] of [[FREE, "ดูแพ็กเกจ", "/pricing?source=settings_billing"], [PRO, "ดูแพ็กเกจ", "/pricing"]] as const) {
    const { page, close } = await open({ me }, { at: "/settings?returnTo=%2Fdashboard" });
    assert.equal(await page.$eval(".se-return", (node) => node.getAttribute("href")), "/dashboard");
    await press(page, name);
    assert.equal(await place(page), to);
    await close();
  }
  const { page, close } = await open({}, { at: "/settings?returnTo=https%3A%2F%2Fexample.com" });
  assert.equal(await page.$(".se-return"), null, "only to a page of this site");
  await close();
});
check("on a phone the open tab stands in the row where it can be seen", async () => {
  const { page, close } = await open({}, { at: "/settings?tab=mcp", size: [360, 640] });
  const seen = () => page.$eval(".se-nav [aria-current]", (node) => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth; });
  assert.ok(await seen());
  await press(page, "แพ็กและนาที", ".se-nav");
  assert.ok(await seen());
  await close();
});

// ── The same requests as the old page ──────────────────────────────────────

type Opened = Awaited<ReturnType<typeof open>>;
type Steps = (opened: Opened) => Promise<unknown>;
const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const choosePicture = (page: Page) => page.evaluate((base64) => {
  const field = document.querySelector<HTMLInputElement>("[data-clip-page] input[type=file]")!;
  const files = new DataTransfer();
  files.items.add(new File([Uint8Array.from(atob(base64), (one) => one.charCodeAt(0))], "face.png", { type: "image/png" }));
  field.files = files.files;
  field.dispatchEvent(new Event("change", { bubbles: true }));
}, PICTURE.toString("base64"));
const choose = (page: Page, value: string) => page.evaluate((wanted) => document.querySelector<HTMLInputElement>(`input[type=radio][value="${wanted}"]`)!.click(), value);
const paySame = ["POST", "/api/payments/credits"];

const ACTIONS: { name: string; world?: World; at?: string; before: Steps; now: Steps; sent: unknown[]; to?: string }[] = [
  {
    name: "the renewal is stopped", sent: [["POST", "/api/payments/cancel-subscription", null]],
    before: async ({ page }) => { await press(page, "ยกเลิกการต่ออายุอัตโนมัติ"); await press(page, "ยืนยันยกเลิก"); },
    now: async ({ page }) => { await press(page, "ยกเลิกการต่ออายุอัตโนมัติ"); await press(page, "ยืนยันยกเลิก"); },
  },
  { name: "the plan is kept after all", world: { me: ENDING }, sent: [["POST", "/api/payments/reactivate", null]], before: ({ page }) => press(page, "ใช้ PRO ต่อ"), now: ({ page }) => press(page, "ใช้ PRO ต่อ") },
  { name: "the portal of Stripe", sent: [["POST", "/api/payments/portal", null]], to: PAY, before: ({ page }) => press(page, "จัดการการสมัคร / วิธีชำระเงิน"), now: ({ page }) => press(page, "จัดการการสมัคร / วิธีชำระเงิน") },
  { name: "from monthly to yearly", sent: [["POST", "/api/payments/switch-annual", null]], to: PAY, before: ({ page }) => press(page, "เปลี่ยนเป็นรายปี — จ่ายถูกลงต่อเดือน"), now: ({ page }) => press(page, "เปลี่ยนเป็นรายปี") },
  {
    name: "a coupon", sent: [["POST", "/api/coupons/validate", { code: "HELLO" }], ["POST", "/api/coupons/redeem", { code: "HELLO" }]],
    before: async ({ page }) => { await type(page, "input[placeholder=PROMO2025]", "hello"); await press(page, "ใช้คูปอง"); },
    now: async ({ page }) => { await type(page, "#se-coupon", "hello"); await page.keyboard.press("Enter"); },
  },
  { name: "a payment is finished", sent: [["POST", "/api/payments/resume", { paymentId: "pay-3" }]], to: PAY, before: ({ page }) => press(page, "ชำระต่อ"), now: ({ page }) => press(page, "ชำระต่อ") },
  {
    name: "a payment is dropped", sent: [["POST", "/api/payments/cancel", { paymentId: "pay-3" }]],
    before: ({ page }) => press(page, "ทิ้งรายการนี้"),
    now: async ({ page, sent }) => { await press(page, "ทิ้งรายการนี้"); await wait(200); assert.deepEqual(sent(), [], "it asks first"); await press(page, "ทิ้งรายการนี้", ".se-ask"); },
  },
  { name: "credits by PromptPay", at: "/settings#credits", sent: [[...paySame, { pack: "popular", method: "promptpay" }]], to: PAY, before: ({ page }) => press(page, "สแกนจ่าย ฿499"), now: ({ page }) => press(page, "สแกนจ่าย ฿499") },
  {
    name: "credits by card, and back to the work", at: "/settings?returnTo=%2Fdashboard#credits", sent: [[...paySame, { pack: "pro", method: "card", returnTo: "/dashboard" }]], to: PAY,
    before: async ({ page }) => { await press(page, "บัตรเครดิต/เดบิต"); await press(page, "ชำระด้วยบัตร ฿799"); },
    now: async ({ page }) => { await page.waitForSelector("[name=se-pack]"); await choose(page, "pro"); await choose(page, "card"); await press(page, "ชำระด้วยบัตร ฿799"); },
  },
  {
    name: "a name", at: "/settings?tab=profile", sent: [["PUT", "/api/user/profile", { name: "New Name" }]],
    before: async ({ page }) => { await type(page, "[data-clip-page] form input:not([type=file])", "New Name"); await press(page, "บันทึกการเปลี่ยนแปลง"); },
    now: async ({ page }) => { await type(page, ".se-field input", "New Name"); await press(page, "บันทึก"); },
  },
  {
    name: "a picture", at: "/settings?tab=profile",
    sent: [["PUT", "/api/user/profile", { name: "Fixture Person" }], ["POST", "/api/user/avatar", { avatar: `data:image/png;base64,${PICTURE.toString("base64")}` }]],
    before: async ({ page }) => { await choosePicture(page); await find(page, "บันทึกรูปทันที"); await press(page, "บันทึกการเปลี่ยนแปลง"); },
    now: async ({ page }) => { await choosePicture(page); await says(page, "ยังไม่ได้บันทึกรูปใหม่"); await press(page, "บันทึก"); },
  },
  {
    name: "a key is kept", at: "/settings?tab=api-keys", sent: [["PUT", "/api/user/api-keys", { heygenKey: "typed-by-hand" }]],
    before: async ({ page }) => { await type(page, "#heygen", "typed-by-hand"); await press(page, "บันทึก"); },
    now: async ({ page }) => { await type(page, "#se-key-heygen", "typed-by-hand"); await press(page, "บันทึกคีย์"); },
  },
  {
    name: "a key is tried", at: "/settings?tab=api-keys", sent: [["PUT", "/api/user/api-keys", { heygenKey: "typed-by-hand" }], ["POST", "/api/user/test-key", { keyType: "heygen" }]],
    before: async ({ page }) => { await type(page, "#heygen", "typed-by-hand"); await press(page, "บันทึกและทดสอบ"); await says(page, "ใช้ได้ (heygen)"); },
    now: async ({ page }) => { await type(page, "#se-key-heygen", "typed-by-hand"); await press(page, "บันทึกและทดสอบ"); await says(page, "ใช้ได้ (heygen)"); },
  },
  {
    name: "a key is deleted", at: "/settings?tab=api-keys", sent: [["PUT", "/api/user/api-keys", { elevenlabsKey: "" }]],
    before: ({ page }) => press(page, "ลบ key"),
    now: async ({ page, sent }) => {
      await press(page, "ลบคีย์ ElevenLabs API Key");
      await says(page, "ลบ ElevenLabs API Key?", "คลิปที่ใช้เสียง ElevenLabs จะทำไม่ได้");
      await wait(200);
      assert.deepEqual(sent(), [], "it asks first");
      await press(page, "ลบคีย์นี้");
    },
  },
  {
    name: "the newer voices", at: "/settings?tab=api-keys", sent: [["PATCH", "/api/user/video-settings", { elevenlabsModel: "v4" }]],
    before: ({ page }) => page.waitForSelector("[role=radio]:not(:disabled)").then(() => page.evaluate(() => (document.querySelectorAll("[role=radio]")[1] as HTMLElement).click())),
    now: ({ page }) => page.waitForSelector("fieldset:not(:disabled) [name=se-model]").then(() => choose(page, "v4")),
  },
];
for (const { name, world, at, before, now, sent, to } of ACTIONS) {
  check(`the same request as the old page: ${name}`, async () => {
    for (const old of [true, false]) {
      const opened = await open(world, { at, old, netErrors: true });
      await (old ? before : now)(opened);
      await becomes(opened.sent, sent);
      if (to) await becomes(() => place(opened.page), to);
      await wait(150);
      assert.deepEqual(opened.sent(), sent, "and nothing more");
      if (old) await opened.page.close(); else await opened.close();
    }
  });
}
check("each section reads what the old page reads, and nothing twice", async () => {
  for (const at of ["/settings", "/settings?tab=profile", "/settings?tab=api-keys"]) {
    const both: string[][] = [];
    for (const old of [true, false]) {
      const { requests, page } = await open({}, { at, old, netErrors: true });
      await wait(700);
      // The lamp in the bar of the new look asks what is being made: that is the frame, not this page.
      both.push(requests.map(({ path, query }) => path + query).filter((one) => one !== "/api/videos/jobs/active"));
      await page.close();
    }
    const [before, now] = both;
    const allowed = new Set(before);
    assert.deepEqual(now.filter((one) => !allowed.has(one)), [], `${at}: nothing new`);
    // The shared HTML is the old look's, so its page stands first for a moment and has asked for these two already.
    const again = (one: string) => Number(/^\/api\/(user\/me|payments\/history)\b/.test(one));
    for (const one of new Set(now)) assert.ok(now.filter((path) => path === one).length <= before.filter((path) => path === one).length + again(one), `${at}: ${one} more often than before`);
  }
});

// ── Money: what is said about it ───────────────────────────────────────────

const CONFIRM = "/api/payments/confirmation";
const RETURNED = "/settings?tab=billing&payment=success&session_id=cs_test_1";
check("back from Stripe: asked until it is paid, then the plan is read again", async () => {
  let turn = 0;
  let isPaid = false;
  const { page, asked, close } = await open({ own: ({ path }) => {
    if (path === "/api/user/me") return { body: isPaid ? PRO : FREE };
    if (path !== CONFIRM) return undefined;
    turn += 1;
    isPaid = turn >= 2;
    return { body: isPaid ? { confirmed: true, status: "PAID", plan: "PRO" } : { confirmed: false, status: "PROCESSING" } };
  } }, { at: RETURNED });
  await says(page, "กำลังยืนยันการชำระเงิน", "ยังไม่เปิดสิทธิ์จนกว่าจะยืนยันสำเร็จ");
  await saysNot(page, "ชำระเงินสำเร็จ");
  assert.equal(await place(page), "/settings?tab=billing", "the number of the session leaves the address");
  await calm(page, 0);
  await shoot(page, "paid-waiting");
  const readBefore = asked("/api/payments/history");
  await says(page, "ชำระเงินสำเร็จ!", "PRO", "เริ่มเขียนสคริปต์");
  await becomes(() => asked("/api/payments/history"), readBefore + 1);
  await calm(page, 1);
  assert.deepEqual(await measure(page, LOOK), {});
  await shoot(page, "paid");
  await press(page, "ปิด");
  await saysNot(page, "ชำระเงินสำเร็จ!");
  await close();
});
check("a payment that is refused, left, or not known is never called paid", async () => {
  for (const [at, own, has, main] of [
    [RETURNED, { body: { confirmed: false, status: "FAILED" } }, "ยังไม่สามารถยืนยันการชำระเงิน", 1],
    [RETURNED, broken, "การยืนยันใช้เวลานานกว่าปกติ", 1],
    ["/settings?tab=billing&payment=success", null, "การยืนยันใช้เวลานานกว่าปกติ", 0],
    ["/settings?tab=billing&payment=cancelled", null, "ยกเลิกการชำระเงิน", 1],
  ] as [string, Answer, string, number][]) {
    const { page, asked, close } = await open({ me: FREE, own: ({ path }) => path === CONFIRM ? own : undefined }, { at, netErrors: true });
    await says(page, has, "ฟรี");
    await saysNot(page, "ชำระเงินสำเร็จ");
    await calm(page, main);
    if (own === broken) {
      const before = asked(CONFIRM);
      await press(page, "ตรวจสอบอีกครั้ง");
      await becomes(() => asked(CONFIRM), before + 1);
    }
    assert.deepEqual(await measure(page, LOOK), {});
    await close();
  }
});
check("credits that were paid for: waiting, there, late, refused, left", async () => {
  const at = "/settings?tab=billing&credits=success&session_id=cs_test_2&returnTo=%2Fdashboard";
  const path = "/api/credits/confirmation";
  const good = await open({ own: (request) => request.path === path ? { body: { confirmed: true, status: "PAID", creditsGranted: 550 } } : undefined }, { at });
  await says(good.page, "เติมเครดิตสำเร็จ!", "+550 เครดิตเข้ากระเป๋าแล้ว");
  assert.equal(await section(good.page), "เครดิต");
  assert.equal(await place(good.page), "/settings?tab=billing&returnTo=%2Fdashboard");
  await calm(good.page, 1);
  // The message lies over the page for a moment.
  await good.page.waitForFunction(() => !document.querySelector("[data-sonner-toast]"));
  await everySize(good.page, "credits-paid", LOOK);
  await good.close();

  const waits = await open({ own: (request) => request.path === path ? { body: { confirmed: false, status: "PENDING" } } : undefined }, { at });
  await says(waits.page, "กำลังยืนยันยอดชำระกับ Stripe");
  await saysNot(waits.page, "เติมเครดิตสำเร็จ");
  await calm(waits.page, 0);
  await waits.close();

  const late = await open({ own: (request) => request.path === path ? "cut" : undefined }, { at, netErrors: true });
  await says(late.page, "กำลังรอสัญญาณยืนยันจากธนาคาร / Stripe");
  await calm(late.page, 1);
  const before = late.asked(path);
  await press(late.page, "ตรวจสอบอีกครั้ง");
  await becomes(() => late.asked(path) > before, true);
  await late.close();

  const refused = await open({ own: (request) => request.path === path ? { body: { confirmed: false, status: "FAILED" } } : undefined }, { at });
  await says(refused.page, "รายการนี้ยังไม่ได้เพิ่มเครดิต");
  await refused.close();

  const gone = await open({}, { at: "/settings?tab=billing&credits=cancelled&pack=starter" });
  await says(gone.page, "สแกนจ่าย ฿199");
  await saysNot(gone.page, "รายการนี้ยังไม่ได้เพิ่มเครดิต");
  await gone.close();
});
check("while founding seats remain there is no second price for a year", async () => {
  for (const founding of [{ active: true, remaining: 12 }, null]) {
    const { page, close } = await open({ own: ({ path }) => path === "/api/founding/status" ? some(founding) : undefined }, { netErrors: true });
    await wait(300);
    await saysNot(page, "จ่ายเป็นรายปี");
    await close();
  }
});
check("a payment cannot be sent twice", async () => {
  let go = () => {};
  const gate = new Promise<void>((resolve) => { go = resolve; });
  const { page, sent, close } = await open({ own: async ({ path }) => { if (path === "/api/payments/credits") { await gate; return { body: { url: PAY } }; } return undefined as never; } }, { at: "/settings#credits" });
  await press(page, "สแกนจ่าย ฿499");
  await says(page, "กำลังเปิดหน้าชำระเงิน");
  await page.evaluate(() => document.querySelector<HTMLElement>(".pk-go")!.click());
  await wait(200);
  assert.equal(sent().length, 1);
  go();
  await becomes(() => place(page), PAY);
  await close();
});

// ── Keys ───────────────────────────────────────────────────────────────────

const KEYS = "/settings?tab=api-keys";
check("a kept key is never shown, not even its last letters, and a typed one stays in its field", async () => {
  const { page, close } = await open({ keys: { elevenlabsKey: kept, heygenKey: kept, pexelsKey: kept } }, { at: KEYS });
  await says(page, "ตั้งแล้ว");
  const html = () => page.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...localStorage, ...sessionStorage }));
  assert.ok(!(await html()).includes(LAST4));
  assert.deepEqual(await page.$$eval(".se-key-in input", (all) => all.map((node) => [(node as HTMLInputElement).type, (node as HTMLInputElement).value, (node as HTMLInputElement).autocomplete])), [["password", "", "off"], ["password", "", "off"]]);
  await type(page, "#se-key-heygen", "typed-by-hand");
  assert.equal(await page.$eval("#se-key-heygen", (node) => (node as HTMLInputElement).type), "password");
  await press(page, "ดูคีย์ HeyGen API Key ที่พิมพ์");
  assert.equal(await page.$eval("#se-key-heygen", (node) => (node as HTMLInputElement).type), "text");
  await press(page, "บันทึกคีย์");
  await becomes(() => page.$eval("#se-key-heygen", (node) => (node as HTMLInputElement).value), "");
  assert.ok(!(await html()).includes("typed-by-hand"), "after it was kept it is gone from the page");
  assert.ok(!(await place(page)).includes("typed"));
  await close();
});
check("a key is erased only by its own button: not by an empty field, not by a second thought", async () => {
  const { page, sent, close } = await open({}, { at: KEYS });
  await type(page, "#se-key-elevenlabs", "ab");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  assert.equal(await page.$eval(".se-form > .se-acts .pk-go", (node) => (node as HTMLButtonElement).disabled), true, "there is nothing to keep");
  await page.keyboard.press("Enter");
  await type(page, "#se-key-elevenlabs", "   ");
  await page.keyboard.press("Enter");
  await type(page, "#se-key-heygen", "typed-by-hand");
  await press(page, "บันทึกคีย์");
  await becomes(sent, [["PUT", "/api/user/api-keys", { heygenKey: "typed-by-hand" }]]);
  await press(page, "ลบคีย์ ElevenLabs API Key");
  assert.equal(await focused(page), "เก็บไว้", "the harmless answer has the focus");
  await page.keyboard.press("Escape");
  await becomes(() => focused(page), "ลบคีย์ ElevenLabs API Key");
  assert.equal(sent().length, 1);
  await close();
});

// ── The rest ───────────────────────────────────────────────────────────────

check("the window for help opens over the whole screen, and the focus comes back", async () => {
  const { page } = await open({}, { size: PHONE });
  await press(page, "ติดต่อทีมงาน");
  await page.waitForFunction(() => [...document.querySelectorAll("textarea")].some((node) => node.checkVisibility()));
  const box = await page.evaluate(() => { let node: HTMLElement | null = document.querySelector("textarea"); while (node && getComputedStyle(node).position !== "fixed") node = node.parentElement; const { top, height } = node!.getBoundingClientRect(); return [top, height, innerHeight]; });
  assert.deepEqual(box.slice(0, 2), [0, box[2]]);
  await page.keyboard.press("Escape");
  await becomes(() => focused(page), "ติดต่อทีมงาน");
  // Not `close`: the window brings styles of its own that this bundle does not understand, and React says so.
  await page.close();
});
check("nothing moves for a person who wants none", async () => {
  const { page, close } = await open({ own: ({ path }) => path === CONFIRM ? { body: { confirmed: false, status: "PENDING" } } : undefined }, { at: RETURNED });
  await says(page, "กำลังยืนยันการชำระเงิน");
  assert.deepEqual(await page.evaluate(() => document.getAnimations().filter((one) => one.playState === "running" && (one.effect as KeyframeEffect).target?.closest(".se")).length), 0);
  await close();
});
check("the old look: today's page, and nothing of the new one", async () => {
  const { page } = await open({}, { old: true, netErrors: true });
  assert.ok(await page.evaluate(() => !document.querySelector(".se, .pk-go") && document.body.innerText.includes("แพ็กเกจ & เครดิต")));
  // The page file loads the new one only when it is drawn; what it loads at once has no part of it.
  const { metafile } = await build({
    entryPoints: ["src/app/(dashboard)/settings/page.tsx"], bundle: true, splitting: true, format: "esm", write: false, metafile: true, outdir: "out",
    jsx: "automatic", tsconfig: "tsconfig.json", external: ["next/*", "@clerk/*"], logLevel: "error",
  });
  const outputs = Object.values(metafile.outputs);
  const first = outputs.find((output) => output.entryPoint?.endsWith("settings/page.tsx"))!;
  const atOnce = new Set(Object.keys(first.inputs));
  for (const { path, kind } of first.imports) if (kind === "import-statement") Object.keys(metafile.outputs[path]?.inputs ?? {}).forEach((one) => atOnce.add(one));
  assert.ok([...atOnce].some((one) => one.endsWith("classic-settings.tsx")));
  assert.deepEqual([...atOnce].filter((one) => /settings-page|settings\.css|-section\.tsx|se-parts|settings-facts|create\/kit/.test(one) && !one.endsWith("credits-billing-section.tsx")), []);
  assert.ok(outputs.some((output) => Object.keys(output.inputs).some((one) => one.endsWith("settings-page.tsx"))));
});

await finish();
