/**
 * The script writer of the new look in a real browser, from fixed answers: every state, the same requests and events
 * as the old page, and the rules of the new look at every window size.
 * Run: npm run verify:hero-script-look-browser   (HERO_SCRIPT_SHOTS=<dir> also saves pictures, HERO_SCRIPT_ONLY=<words> runs one)
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import puppeteer, { type Page } from "puppeteer";
import { lookProblems } from "./look-page-checks.mts";
import { bundleStudio, hydrationProblems, serverHtml, studioHtml } from "./studio-browser-harness.mts";

const shots = process.env.HERO_SCRIPT_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const { appJs, appCss } = await bundleStudio(`
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
import HeroScriptPage from "./src/app/(dashboard)/hero-script/page";
import { LockedSwitch } from "./src/components/script/locked-switch";
import { usePathname } from "next/navigation";
function Here() { const at = usePathname(); return at === "/hero-script" ? <HeroScriptPage /> : at === "/locked" ? <LockedSwitch entitlementSource="free" isTrial={false} /> : at === "/locked-trial" ? <LockedSwitch entitlementSource="trial" isTrial /> : <p>elsewhere</p>; }
const tree = <DashboardLayout><Here /></DashboardLayout>;`, {
  sonner: `const say=(kind)=>(message)=>{(window.__toasts??=[]).push([kind,String(message)])}; export const toast=Object.assign(say("plain"),{error:say("error"),success:say("success"),warning:say("warning"),info:say("info")}); export const Toaster=()=>null;`,
});

const iso = "2026-12-20T03:00:00.000Z";
type Row = Record<string, unknown> & { id: string; topic: string; status: string };
const row = (id: string, topic: string, more: object = {}): Row => ({
  id, topic, brandProfileId: null, brandName: null, durationSec: 60, hookFormula: "question-poll", structure: "how-to",
  hookText: "เงินเดือนออกวันนี้ แล้วสิ้นเดือนเหลือเท่าไร", bodyText: "คนส่วนใหญ่ใช้ก่อนแล้วค่อยเก็บ\nลองสลับดู หักเก็บก่อนตั้งแต่วันแรก\nแล้วใช้เท่าที่เหลือ", ctaText: "ลองเดือนนี้ แล้วมาเล่าให้ฟัง",
  status: "draft", editorProjectId: null, editorProjectAvailable: false, createdAt: iso, updatedAt: iso, ...more,
});
const brand = (id: string, name: string, more: object = {}) => ({
  id, name, niche: "เรื่องเงินใกล้ตัว", audience: "มนุษย์เงินเดือน", tone: "เป็นกันเอง", bannedWords: ["รวยเร็ว"], ctaStyle: "follow", language: "th",
  sampleText: null, sampleUrl: null, analysisNotes: "", isVersioned: false, activeRevisionNumber: 0, createdAt: iso, updatedAt: iso, ...more,
});
const BRANDS = [brand("b1", "ช่องการเงิน"), brand("b2", "ร้านกาแฟหน้าปากซอย", { isVersioned: true, activeRevisionNumber: 2 }), brand("b3", "ช่องสุขภาพ"), brand("b4", "ช่องท่องเที่ยว"), brand("b5", "ช่องสอนทำอาหาร")];
const LIBRARY = [
  row("last", "วิธีเก็บเงินก้อนแรกให้ได้ใน 6 เดือน แบบไม่ต้องอดกาแฟ"),
  row("sent", "ทำไมร้านเล็กถึงขายดีกว่าร้านใหญ่", { status: "sent", editorProjectId: "p-old", editorProjectAvailable: true, brandProfileId: "b1", brandName: "ช่องการเงิน" }),
  row("gone", "ห้าอย่างที่ควรถามก่อนเซ็นสัญญาเช่า", { status: "sent" }),
  ...Array.from({ length: 22 }, (_, n) => row(`r${n}`, `เรื่องที่เขียนไว้ ${n + 1}`)),
];
const OPENINGS = [
  { formula: "question-poll", text: "เคยไหม เงินเดือนขึ้นแต่เงินเก็บเท่าเดิม" }, { formula: "contrarian", text: "เลิกเก็บเงินได้แล้ว ถ้ายังเก็บแบบนี้อยู่" },
  { formula: "shock-number", text: "คนไทย 7 ใน 10 ไม่มีเงินสำรองถึง 3 เดือน" }, { formula: "direct-callout", text: "ใครเงินเดือนไม่ถึงสามหมื่น ฟังทางนี้" }, { formula: "mistake-warning", text: "อย่าเพิ่งออมเงิน ถ้ายังไม่ได้ทำสิ่งนี้" },
];
const WRITTEN = { hookFormula: OPENINGS[0].formula, hookText: OPENINGS[0].text, alternativeHooks: OPENINGS.slice(1), structure: "how-to", bodyText: "คนส่วนใหญ่ใช้ก่อนแล้วค่อยเก็บ\nสุดท้ายไม่เหลือสักเดือน\nลองสลับดู หักเก็บก่อนตั้งแต่วันแรก\nแล้วใช้เท่าที่เหลือ", ctaText: "ลองเดือนนี้ แล้วมาเล่าให้ฟัง" };

type Answer = { status?: number; body?: unknown; hold?: Promise<void> };
type World = {
  look: boolean; plan: string; cohort: string | null; brands: ReturnType<typeof brand>[]; rows: Map<string, Row>; asked: string[];
  /** What the next request of a kind gets instead: `POST generate`, `PUT script`, … */
  next: Record<string, Answer[]>;
};
const worlds = new Map<string, World>();
const ssr: Record<string, string> = {};
const server = createServer((req, res) => {
  const { pathname, searchParams, search } = new URL(req.url ?? "/", "http://x");
  const send = (type: string, body: string | Buffer, status = 200) => { res.writeHead(status, { "Content-Type": type }); res.end(body); };
  const json = (body: unknown, status = 200) => send("application/json", JSON.stringify(body), status);
  const world = worlds.get(/case=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
  if (pathname === "/app.js") return send("text/javascript", appJs);
  if (pathname === "/app.css") return send("text/css", appCss);
  if (pathname.startsWith("/brand/") || pathname.startsWith("/create/")) return send(pathname.endsWith("svg") ? "image/svg+xml" : "image/jpeg", readFileSync(`public${pathname}`));
  if (pathname === "/api/user/me") return json({ id: "account-1", role: "USER", plan: world?.plan, effectivePlan: world?.plan, heroScriptCohort: world?.cohort, minuteQuota: true, minutesLimit: 80, minutesUsed: 8, newLookAvailable: world?.look });
  if (pathname === "/api/notifications") return json([]);
  if (!world || !/^\/api\/(scripts|brand-profiles)/.test(pathname)) return pathname.startsWith("/api/") ? json({}) : send("text/html;charset=utf-8", studioHtml(ssr[pathname] ?? ""));
  let raw = "";
  req.on("data", (part) => { raw += part; });
  req.on("end", async () => {
    const body = raw ? JSON.parse(raw) : {};
    const [, , group, one, act] = pathname.split("/");
    const known = ["library", "hooks", "ideas", "generate", "regen-section", "compact"].includes(one ?? "") ? one : act ?? (one ? "script" : group);
    const recent = known === "library" && searchParams.get("pageSize") === "1";
    const kind = `${req.method} ${recent ? "recent" : group === "brand-profiles" ? one && !["analyze", "niche-ideas"].includes(one) ? "brand" : one ?? "brands" : known}`;
    world.asked.push(`${req.method} ${pathname}${search}${raw ? ` ${raw}` : ""}`);
    const given = world.next[kind]?.shift();
    if (given?.hold) await given.hold;
    if (given && (given.status || given.body)) return json(given.body ?? {}, given.status ?? 200);
    if (group === "brand-profiles") {
      if (kind === "GET brands") return json(world.brands);
      if (kind === "POST analyze") return json({ niche: "รีวิวของใช้ในครัว", audience: "คนทำอาหารเองที่บ้าน", tone: "ตรงไปตรงมา", analysisNotes: "ชอบเปิดด้วยคำถาม", ctaStyle: "follow" });
      if (kind === "POST niche-ideas") return json({ niches: [{ niche: "เก็บเงินของคนเพิ่งเริ่มทำงาน", why: "คนถามซ้ำทุกเดือน", audience: "คนอายุ 22 ถึง 28", sampleTopics: ["เงินเดือนแรก", "กองทุนฉุกเฉิน"] }] });
      if (kind === "POST brands") { const made = brand(`new-${world.brands.length}`, body.name, body); world.brands = [...world.brands, made]; return json(made, 201); }
      if (kind === "PUT brand") { world.brands = world.brands.map((x) => x.id === one ? { ...x, ...body } : x); return json(world.brands.find((x) => x.id === one)); }
      world.brands = world.brands.filter((x) => x.id !== one);
      return json({});
    }
    if (kind === "GET library" || recent) {
      const all = [...world.rows.values()].filter((x) => (searchParams.get("status") ?? "all") === "all" || x.status === searchParams.get("status"))
        .filter((x) => x.topic.includes(searchParams.get("q") ?? ""))
        .filter((x) => { const b = searchParams.get("brandProfileId"); return !b || (b === "none" ? !x.brandProfileId : x.brandProfileId === b); });
      const page = Number(searchParams.get("page") ?? 1), pageSize = Number(searchParams.get("pageSize") ?? 20), start = (page - 1) * pageSize;
      return json({ items: all.slice(start, start + pageSize), brandOptions: world.brands.map(({ id, name }) => ({ id, name })), total: all.length, page, pageSize, hasNextPage: start + pageSize < all.length });
    }
    if (kind === "POST hooks") return json({ hooks: OPENINGS });
    if (kind === "POST ideas") return json({ ideas: [{ topic: "เงินเดือนแรกควรทำอะไรก่อน", angle: "เล่าจากมุมคนที่พลาดมาแล้ว" }, { topic: "ค่าใช้จ่ายที่ตัดได้โดยไม่รู้สึกลำบาก", angle: "ให้ลองทำตามวันนี้เลย" }] });
    if (kind === "POST generate") return json(body.mode === "quick" ? WRITTEN : { structure: "how-to", bodyText: WRITTEN.bodyText, ctaText: WRITTEN.ctaText });
    if (kind === "POST regen-section") return json({ text: "ข้อความที่เขียนใหม่", ...(body.target === "hook" ? { formula: "contrarian" } : {}) });
    if (kind === "POST compact") return json({ bodyText: "สั้นลงแล้ว", ctaText: "ติดตามไว้นะ" });
    if (kind === "POST send-to-editor") { world.rows.set(one, { ...world.rows.get(one)!, status: "sent", editorProjectId: "p-new", editorProjectAvailable: true }); return json({ projectId: "p-new" }); }
    if (kind === "POST scripts") { const made = row(`made-${world.rows.size}`, body.topic, body); world.rows.set(made.id, made); return json(made, 201); }
    if (kind === "PUT script") { const kept = { ...world.rows.get(one)!, ...body, id: one }; world.rows.set(one, kept); return json(kept); }
    if (kind === "DELETE script") { world.rows.delete(one); return json({}); }
    return world.rows.has(one) ? json(world.rows.get(one)) : json({ error: "ไม่พบสคริปต์นี้" }, 404);
  });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });

type Size = readonly [number, number];
const DESK: Size = [1440, 900], PHONE: Size = [390, 844];
const visit = async (given: Partial<Omit<World, "rows">> & { rows?: Row[] } = {}, { size = DESK, at = "/hero-script", still = true } = {}) => {
  const { rows = LIBRARY, ...rest } = given;
  const world: World = { look: true, plan: "PRO", cohort: "paid", brands: BRANDS, asked: [], next: {}, ...rest, rows: new Map(rows.map((one) => [one.id, one])) };
  const id = String(worlds.size + 1);
  worlds.set(id, world);
  const context = await browser.createBrowserContext();
  await context.setCookie({ name: "case", value: id, domain: "127.0.0.1", path: "/" });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  await page.setViewport({ width: size[0], height: size[1] });
  if (still) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  if (world.look) await page.evaluateOnNewDocument(() => localStorage.setItem("studio-look-available", "1"));
  await page.goto(`${base}${at}`, { waitUntil: "load" });
  if (world.look) await page.waitForSelector(".hs");
  // Until the look is settled the frame keeps the page hidden: nothing can be read, focused or typed before that.
  if (world.look) await page.waitForFunction(() => !document.documentElement.hasAttribute("data-look-pending"));
  // The list of brands and the last script have answered: nothing moves under a click any more.
  if (world.look && at.startsWith("/hero-script")) await page.waitForFunction((want) => document.querySelector("#hs-brand-button") && (!want || document.querySelector(".hs-last")), {}, rows.some((one) => one.status === "draft"));
  await page.evaluate(() => document.fonts.ready);
  const close = async () => {
    assert.deepEqual(problems, [], "no page error");
    assert.deepEqual(await hydrationProblems(page), [], "React had to repair the server HTML");
    await context.close();
  };
  return { page, world, close };
};
const shot = async (page: Page, name: string, size: Size = DESK) => {
  if (!shots) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(shots, `script-${name}-${size[0]}.png`) as `${string}.png` });
};
const says = (page: Page, words: string, where = ".hs") => page.waitForFunction((w, s) => [...document.querySelectorAll<HTMLElement>(s)].some((node) => node.innerText.includes(w)), {}, words, where);
const text = (page: Page) => page.$eval(".hs", (node) => (node as HTMLElement).innerText);
const node = async (page: Page, words: string, where: string) => {
  const found = await page.waitForFunction((w, s) => {
    const all = [...document.querySelectorAll<HTMLElement>(`${s} button, ${s} a, ${s} summary, ${s} label`)].filter((one) => one.offsetParent && (one.innerText.trim() === w || one.getAttribute("aria-label") === w));
    return all[0] ?? [...document.querySelectorAll<HTMLElement>(`${s} button, ${s} a`)].find((one) => one.offsetParent && one.innerText.includes(w)) ?? null;
  }, {}, words, where);
  return found.asElement() as import("puppeteer").ElementHandle<HTMLElement>;
};
const press = async (page: Page, words: string, where = ".hs") => {
  const top = await page.$("dialog[open]") ? "dialog[open]" : where;
  await (await node(page, words, top)).click();
};
const write = async (page: Page, words: string) => { await page.focus("#hs-topic"); await page.keyboard.type(words); };
const main = (page: Page) => page.$$eval(".hs .pk-go", (all) => all.filter((one) => (one as HTMLElement).offsetParent).map((one) => (one as HTMLElement).innerText.trim()));
const well = async (page: Page, what: string, root = ".hs") => assert.deepEqual(await lookProblems(page, root), [], what);
const events = (page: Page, name: string) => page.evaluate((n) => ((window as unknown as { __events?: [string, unknown][] }).__events ?? []).filter(([one]) => one === n).map(([, more]) => more), name);
const toasts = (page: Page) => page.evaluate(() => (window as unknown as { __toasts?: string[][] }).__toasts ?? []);
const focused = (page: Page) => page.evaluate(() => document.activeElement?.id || (document.activeElement as HTMLElement)?.innerText?.trim() || document.activeElement?.tagName);
const closed = (page: Page) => page.waitForFunction(() => !document.querySelector("dialog[open]"));
const gate = () => { let open!: () => void; const hold = new Promise<void>((resolve) => { open = resolve; }); return { hold, open }; };
const posts = (world: World, part: string) => world.asked.filter((line) => line.includes(part) && !line.startsWith("GET")).map((line) => line.replace(/^(\S+ \S+) /, "$1|").split("|")).map(([where, body]) => [where, body ? JSON.parse(body) : null]);
const TOPIC = "ทำไมเงินเดือนขึ้นแต่ไม่มีเงินเก็บ";

const checks: Record<string, () => Promise<void>> = {
  "the old look stays the old page, and asks for each thing once": async () => {
    const { page, world, close } = await visit({ look: false });
    await page.waitForSelector('input[aria-label="หัวข้อสคริปต์"]');
    await page.waitForFunction(() => document.body.innerText.includes("ทำร่างล่าสุดต่อ"));
    assert.equal(await page.$(".pk, .hs"), null);
    assert.deepEqual(world.asked.sort(), ["GET /api/brand-profiles", "GET /api/scripts/library?status=draft&page=1&pageSize=1"]);
    await close();
  },
  "the new look asks for the same things once, and starts from an example": async () => {
    const { page, world, close } = await visit();
    assert.deepEqual([...world.asked].sort(), ["GET /api/brand-profiles", "GET /api/scripts/library?status=draft&page=1&pageSize=1"]);
    assert.deepEqual(await main(page), ["เขียนสคริปต์ให้เลย"]);
    assert.equal(await page.$eval(".hs .pk-go", (one) => (one as HTMLButtonElement).disabled), true, "nothing to write about yet");
    for (const words of ["อยากเล่าเรื่องอะไร", "ความยาว", "แบรนด์และโทน", "วิธีเล่า", "ปิดท้าย", "ลองเริ่มจากเรื่องนี้", "เขียนต่อ: วิธีเก็บเงินก้อนแรก"]) await says(page, words);
    await well(page, "start");
    await shot(page, "start");
    await press(page, "3 นิสัยตอนเช้า");
    assert.equal(await page.$eval("#hs-topic", (one) => (one as HTMLTextAreaElement).value), "3 นิสัยตอนเช้าที่ทำให้เหนื่อยทั้งวันโดยไม่รู้ตัว");
    assert.equal(await focused(page), "hs-topic");
    assert.equal((await events(page, "hero_script_starter_topic_clicked")).length, 1);
    await close();
  },
  "a topic becomes a script, is kept, is changed, and goes to the editor": async () => {
    for (const size of [DESK, PHONE]) {
      const { page, world, close } = await visit({}, { size });
      const wait = gate();
      world.next["POST generate"] = [{ hold: wait.hold }];
      await write(page, TOPIC);
      await page.keyboard.press("Enter");
      assert.equal(await page.$eval("#hs-topic", (one) => (one as HTMLTextAreaElement).value), TOPIC, "a topic is one line");
      await page.keyboard.down("Control"); await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await page.keyboard.up("Control");
      await says(page, "กำลังเขียนทั้งเรื่อง");
      assert.equal(await page.$eval(".hs > [role=status]", (one) => one.textContent), "กำลังเขียนสคริปต์");
      await well(page, "writing");
      await shot(page, "writing", size);
      wait.open();
      await page.waitForSelector("#hs-script");
      assert.deepEqual(posts(world, "/generate"), [["POST /api/scripts/generate", { mode: "quick", topic: TOPIC, brandProfileId: null, stylePreset: null, durationSec: 60, structure: null, ctaStyle: null }]], "asked once");
      assert.equal((await events(page, "hero_script_generated")).length, 1);
      await page.waitForFunction(() => document.querySelector(".hs > [role=status]")?.textContent === "เขียนเสร็จแล้ว");
      await says(page, "บันทึกแล้ว");
      assert.equal(posts(world, "POST /api/scripts ").length || world.asked.filter((line) => line.startsWith("POST /api/scripts {")).length, 1, "kept once");
      assert.deepEqual(await main(page), ["ส่งไปตัดต่อ"]);
      await well(page, "a script");
      await page.evaluate(() => { document.querySelector(".hs-view")!.scrollTop = 0; });
      await shot(page, "draft", size);
      await page.evaluate(() => document.querySelector(".hs-paper")!.scrollIntoView());
      await shot(page, "draft-paper", size);
      // Another opening takes the place of the one in use, which stays to choose.
      await press(page, "ดูอีก 4 แบบ");
      await well(page, "other openings");
      await shot(page, "swap", size);
      await press(page, OPENINGS[2].text);
      assert.equal(await page.$eval("#hs-p-hook", (one) => (one as HTMLTextAreaElement).value), OPENINGS[2].text);
      await press(page, "เขียนใหม่ เนื้อเรื่อง");
      await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("#hs-p-body")?.value === "ข้อความที่เขียนใหม่");
      await press(page, "ย่อให้พอดี 60 วินาที");
      await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("#hs-p-body")?.value === "สั้นลงแล้ว");
      await page.focus("#hs-p-cta");
      await page.keyboard.type(" ครับ");
      await press(page, "ส่งไปตัดต่อ");
      await page.waitForFunction(() => location.pathname === "/video-editor");
      assert.equal(await page.evaluate(() => location.search), "?projectId=p-new");
      const made = [...world.rows.values()].at(-1)!;
      assert.deepEqual([made.bodyText, made.hookText, String(made.ctaText).includes("ครับ")], ["สั้นลงแล้ว", OPENINGS[2].text, true], "the last words were kept before it was sent");
      assert.deepEqual([(await events(page, "hero_script_handoff_requested")).length, (await events(page, "hero_script_handoff_completed")).length], [1, 1]);
      await close();
    }
  },
  "an opening line first": async () => {
    for (const size of [DESK, PHONE]) {
      const { page, world, close } = await visit({}, { size });
      const wait = gate();
      world.next["POST hooks"] = [{ hold: wait.hold }];
      await write(page, TOPIC);
      await press(page, "เลือกประโยคเปิดก่อน");
      await page.waitForSelector(".hs-open .hs-wait");
      await shot(page, "openings-wait", size);
      wait.open();
      await says(page, OPENINGS[4].text);
      assert.deepEqual(await main(page), ["เขียนสคริปต์ให้เลย"]);
      await press(page, OPENINGS[1].text);
      await page.waitForFunction(() => document.activeElement?.closest(".hs-lines") && document.activeElement.tagName === "TEXTAREA");
      assert.deepEqual(await main(page), ["เขียนต่อจากประโยคนี้"]);
      await well(page, "openings");
      await page.evaluate(() => document.querySelector(".hs-open")!.scrollIntoView());
      await shot(page, "openings", size);
      await page.keyboard.press("End");
      await page.keyboard.type(" จริงนะ");
      await press(page, "เขียนต่อจากประโยคนี้");
      await page.waitForSelector("#hs-script");
      const asked = posts(world, "/generate");
      assert.equal(asked.length, 1);
      assert.deepEqual([asked[0][1].hookText, asked[0][1].hookFormula, asked[0][1].mode], [`${OPENINGS[1].text} จริงนะ`, "contrarian", undefined]);
      assert.equal((await events(page, "hero_script_hook_selected")).length, 1);
      await close();
    }
  },
  "ideas for a topic": async () => {
    const { page, close } = await visit();
    await press(page, "คิดไอเดียให้หน่อย");
    await press(page, "ค่าใช้จ่ายที่ตัดได้");
    assert.equal(await page.$eval("#hs-topic", (one) => (one as HTMLTextAreaElement).value), "ค่าใช้จ่ายที่ตัดได้โดยไม่รู้สึกลำบาก");
    assert.deepEqual(await events(page, "hero_script_idea_selected"), [{ position: 2 }]);
    await well(page, "ideas");
    await shot(page, "ideas");
    await close();
  },
  "it did not work: said once, in the page, with the way out": async () => {
    const cases = [
      ["failed", { status: 500, body: { error: "internal_error" } }, ["หัวข้อที่พิมพ์ไว้ยังอยู่", "ลองอีกครั้ง"], ["ดูแผนราคา", "internal_error"]],
      ["quota", { status: 429, body: { code: "QUOTA_AI_TEXT", message: "ใช้ครบแล้ว" } }, ["ใช้โควตา AI ครบรอบนี้แล้ว", "ดูแผนราคา", "ลองอีกครั้ง"], []],
      ["trial-over", { status: 403, body: { error: "ช่วงทดลองเขียนครบ 3 สคริปต์แล้ว", code: "SCRIPT_LIMIT" } }, ["ช่วงทดลองเขียนครบ 3 สคริปต์แล้ว", "ดูแผนราคา"], ["ลองอีกครั้ง"]],
      ["key", { status: 409, body: { code: "KEY_REQUIRED", action: "/settings?tab=api-keys" } }, ["ไปใส่คีย์ในตั้งค่า", "ลองอีกครั้ง"], ["ดูแผนราคา"]],
    ] as const;
    await Promise.all(cases.map(async ([name, answer, there, not], index) => {
      const size = index % 2 ? PHONE : DESK;
      const { page, world, close } = await visit({}, { size });
      world.next["POST generate"] = [answer];
      await write(page, TOPIC);
      await press(page, "เขียนสคริปต์ให้เลย");
      await page.waitForSelector(".hs-bad");
      const all = await text(page);
      for (const words of there) assert.ok(all.includes(words), `${name}: ${words}`);
      for (const words of not) assert.ok(!all.includes(words), `${name} must not say ${words}`);
      assert.deepEqual(await toasts(page), [], "not said a second time over the page");
      await well(page, name);
      await page.evaluate(() => document.querySelector(".hs-bad")!.scrollIntoView({ block: "center" }));
      await shot(page, name, size);
      if (name === "failed") {
        await press(page, "ลองอีกครั้ง");
        await page.waitForSelector("#hs-script");
        assert.equal(await page.$(".hs-bad"), null);
        assert.equal(posts(world, "/generate").length, 2);
      } else if (name !== "key") {
        await press(page, "ดูแผนราคา");
        await page.waitForFunction(() => location.pathname === "/pricing");
      }
      await close();
    }));
  },
  "no opening line, too long, not kept: the script says what it needs": async () => {
    const { page, world, close } = await visit();
    world.next["POST generate"] = [{ body: { ...WRITTEN, bodyText: Array.from({ length: 60 }, () => "ประโยคนี้ยาวพอให้พูดเกินเวลาที่ตั้งไว้แน่นอน").join("\n") } }];
    await write(page, TOPIC);
    await press(page, "เขียนสคริปต์ให้เลย");
    await says(page, "ยาวเกินไป พูดไม่จบใน 60 วินาที");
    await says(page, "บันทึกแล้ว");
    await well(page, "too long");
    await shot(page, "too-long");
    const kept = world.asked.length;
    await page.click("#hs-p-hook", { count: 3 });
    await page.keyboard.press("Backspace");
    await says(page, "ใส่ประโยคเปิดก่อน");
    assert.equal(await page.$eval(".hs .pk-go", (one) => (one as HTMLButtonElement).disabled), true);
    assert.equal(world.asked.length, kept, "nothing is sent without an opening line");
    world.next["PUT script"] = [{ status: 500 }];
    await page.keyboard.type("เปิดใหม่");
    await says(page, "บันทึกไม่สำเร็จ");
    await well(page, "not kept");
    await shot(page, "not-kept");
    await press(page, "บันทึกอีกครั้ง");
    await says(page, "บันทึกแล้ว");
    await close();
  },
  "leaving words behind is asked first": async () => {
    const { page, world, close } = await visit();
    await write(page, "เรื่องที่ยังไม่ได้เขียน");
    await press(page, "เขียนต่อ: วิธีเก็บเงินก้อนแรก");
    await says(page, "ทิ้งที่พิมพ์ไว้ไหม", "dialog");
    await well(page, "asked", "dialog[open]");
    await shot(page, "ask-leave");
    await page.keyboard.press("Escape");
    await closed(page);
    assert.match(await focused(page) ?? "", /^เขียนต่อ/, "the focus is back on what was pressed");
    assert.equal(await page.$eval("#hs-topic", (one) => (one as HTMLTextAreaElement).value), "เรื่องที่ยังไม่ได้เขียน");
    await press(page, "เขียนต่อ: วิธีเก็บเงินก้อนแรก");
    await press(page, "ทิ้งแล้วไปต่อ");
    await page.waitForSelector("#hs-script");
    assert.equal(await page.$(".hs-last"), null, "no way to what is already open");
    // It cannot be kept: stay, try again, and only then go on.
    await page.focus("#hs-p-cta");
    await page.keyboard.type(" ใหม่");
    world.next["PUT script"] = [{ status: 500 }, { status: 500 }];
    await press(page, "เริ่มเรื่องใหม่");
    await says(page, "บันทึกไม่สำเร็จ", "dialog");
    await shot(page, "ask-not-kept");
    await press(page, "บันทึกอีกครั้ง");
    await says(page, "บันทึกไม่สำเร็จ", "dialog");
    await page.keyboard.press("Escape");
    await closed(page);
    assert.ok(await page.$("#hs-script"), "still here after going back once");
    await press(page, "เริ่มเรื่องใหม่");
    await page.waitForFunction(() => !document.querySelector("#hs-script"));
    assert.ok(String(world.rows.get("last")!.ctaText).includes("ใหม่"), "kept before it was cleared");
    await close();
  },
  "brand and tone: chosen, made, changed, taken away, by keyboard": async () => {
    for (const size of [DESK, PHONE]) {
      const { page, world, close } = await visit({}, { size });
      await page.focus("#hs-brand-button");
      await page.keyboard.press("Enter");
      await says(page, "แบรนด์ของฉัน", "dialog");
      await well(page, "choose", "dialog[open]");
      await shot(page, "brands", size);
      assert.deepEqual(await page.$$eval("dialog a[href^='/brands?']", (all) => all.map((one) => one.getAttribute("href"))), ["/brands?brand=b2"], "a brand of the new kind is changed on its own page");
      await press(page, "ช่องการเงิน");
      await closed(page);
      assert.equal(await focused(page), "hs-brand-button");
      await write(page, TOPIC);
      await press(page, "เขียนสคริปต์ให้เลย");
      await page.waitForSelector("#hs-script");
      assert.deepEqual([posts(world, "/generate")[0][1].brandProfileId, posts(world, "/generate")[0][1].stylePreset], ["b1", null]);
      // The other way: a tone instead of a brand.
      await page.focus("#hs-brand-button"); await page.keyboard.press("Enter");
      await press(page, "สอนทำ");
      await closed(page);
      await page.waitForFunction(() => document.querySelector("#hs-brand-button")?.textContent?.includes("สอนทำ"));
      // Changing one: Tab goes through every field, the ones of many lines too, and stays in the sheet.
      await page.focus("#hs-brand-button"); await page.keyboard.press("Enter");
      await press(page, "แก้ ช่องการเงิน");
      await says(page, "แก้แบรนด์", "dialog");
      await well(page, "form", "dialog[open]");
      await shot(page, "brand-form", size);
      const seen = new Set<string>();
      for (let n = 0; n < 16; n += 1) {
        seen.add(await page.evaluate(() => `${!!document.activeElement?.closest("dialog")} ${document.activeElement?.tagName}`));
        await page.keyboard.press("Tab");
      }
      assert.ok(seen.has("true TEXTAREA") && seen.has("true SELECT") && ![...seen].some((one) => one.startsWith("false") && !one.includes("BODY")), [...seen].join(", "));
      await page.click("#hs-f-name", { count: 3 });
      await page.keyboard.press("Backspace");
      await press(page, "บันทึก");
      await page.waitForSelector("dialog [role=alert]");
      assert.deepEqual(await toasts(page), [], "said in the sheet, not under it");
      await shot(page, "brand-form-bad", size);
      await page.focus("#hs-f-name");
      await page.keyboard.type("ช่องเงินใกล้ตัว");
      await press(page, "บันทึก");
      await closed(page);
      assert.equal(posts(world, "/brand-profiles/b1").length, 1);
      // Taking one away.
      await page.focus("#hs-brand-button"); await page.keyboard.press("Enter");
      await press(page, "ลบ ช่องสุขภาพ");
      await says(page, "นำแบรนด์ออกไหม", "dialog");
      assert.equal(await focused(page), "เก็บไว้");
      await press(page, "นำออก");
      await closed(page);
      assert.deepEqual(world.asked.filter((line) => line.startsWith("DELETE")), ["DELETE /api/brand-profiles/b3"]);
      await close();
    }
  },
  "a brand from an example, and a narrower subject": async () => {
    const { page, world, close } = await visit({ brands: [], plan: "BUSINESS" });
    await page.focus("#hs-brand-button"); await page.keyboard.press("Enter");
    await shot(page, "brands-none");
    await press(page, "สร้างแบรนด์แบบย่อ");
    await press(page, "อ่านจากตัวอย่าง");
    await press(page, "อ่านตัวอย่างนี้");
    await page.waitForSelector("dialog [role=alert]");
    await well(page, "example", "dialog[open]");
    await shot(page, "brand-example");
    await page.focus("dialog textarea");
    await page.keyboard.type("กระทะใบนี้ดีจริงไหม ลองใช้มาสามเดือน");
    await press(page, "อ่านตัวอย่างนี้");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#hs-f-niche")?.value === "รีวิวของใช้ในครัว");
    await press(page, "ช่วยคิดให้แคบลง");
    await says(page, "เลือกเรื่องที่แคบลง", "dialog");
    await well(page, "narrower", "dialog[open]");
    await shot(page, "brand-narrow");
    await press(page, "เก็บเงินของคนเพิ่งเริ่มทำงาน");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#hs-f-niche")?.value === "เก็บเงินของคนเพิ่งเริ่มทำงาน");
    await page.focus("#hs-f-name");
    await page.keyboard.type("ช่องใหม่");
    await press(page, "บันทึก");
    await closed(page);
    assert.equal(posts(world, "/brand-profiles").filter(([where]) => where === "POST /api/brand-profiles").length, 1);
    await close();
  },
  "the kept scripts: looked for, opened, sent, deleted": async () => {
    for (const size of [DESK, PHONE]) {
      const { page, world, close } = await visit({}, { size });
      await press(page, "สคริปต์ที่เก็บไว้");
      await says(page, "25 สคริปต์");
      assert.equal(await page.$$eval(".hs-row", (all) => all.length), 20);
      await well(page, "library");
      await shot(page, "library", size);
      await press(page, "ถัดไป");
      await says(page, "หน้า 2 จาก 2");
      await page.waitForFunction(() => document.querySelectorAll(".hs-row").length === 5);
      // A space asks for nothing, so the way back stays open.
      await page.type(".hs-find input", " ");
      await new Promise((done) => setTimeout(done, 500));
      await press(page, "ก่อนหน้า");
      await page.waitForFunction(() => document.querySelectorAll(".hs-row").length === 20);
      await page.focus(".hs-find input");
      await page.keyboard.press("Backspace");
      await press(page, "ส่งไปตัดต่อแล้ว");
      await page.waitForFunction(() => document.querySelectorAll(".hs-row").length === 2);
      await well(page, "sent ones");
      await shot(page, "library-sent", size);
      await page.type(".hs-find input", "ไม่มีเรื่องนี้");
      await says(page, "ไม่พบสคริปต์ที่ค้นหา");
      await shot(page, "library-none", size);
      await press(page, "ดูสคริปต์ทั้งหมด");
      await page.waitForFunction(() => document.querySelectorAll(".hs-row").length === 20);
      await press(page, "ลบ เรื่องที่เขียนไว้ 1");
      await says(page, "ลบแล้วเอากลับมาไม่ได้", "dialog");
      await well(page, "delete", "dialog[open]");
      await shot(page, "library-delete", size);
      await press(page, "ลบ");
      await closed(page);
      assert.ok(!world.rows.has("r0"));
      await page.waitForFunction(() => document.querySelector(".hs-count")?.textContent?.startsWith("24"));
      await press(page, "ทำไมร้านเล็กถึงขายดีกว่าร้านใหญ่");
      await page.waitForSelector("#hs-script");
      await says(page, "ส่งไปตัดต่อแล้ว แก้ตรงนี้ไม่เปลี่ยนงานที่ส่งไป");
      assert.deepEqual(await main(page), ["สร้างงานใหม่"]);
      await shot(page, "sent", size);
      await press(page, "เปิดงานเดิม");
      await page.waitForFunction(() => location.search === "?projectId=p-old");
      assert.equal((await events(page, "hero_script_script_opened")).length, 1);
      await close();
    }
  },
  "the kept scripts: none yet, did not load": async () => {
    for (const size of [DESK, PHONE]) {
      const { page, world, close } = await visit({ rows: [] }, { size });
      world.next["GET library"] = [{ status: 500, body: { error: "internal_error" } }];
      await press(page, "สคริปต์ที่เก็บไว้");
      await says(page, "โหลดสคริปต์ไม่ได้");
      await well(page, "library failed");
      await shot(page, "library-failed", size);
      await press(page, "ลองอีกครั้ง");
      await says(page, "ยังไม่มีสคริปต์");
      assert.deepEqual(await main(page), ["เริ่มเขียน"]);
      await well(page, "library empty");
      await shot(page, "library-empty", size);
      await press(page, "เริ่มเขียน");
      await page.waitForFunction(() => document.querySelector<HTMLElement>("#hs-topic")?.offsetParent);
      await close();
    }
  },
  "a trial, and a topic that came from another page": async () => {
    const { page, close } = await visit({ cohort: "trial", rows: [] }, { size: PHONE, at: `/hero-script?seriesSeed=${encodeURIComponent("ตอนต่อไปของเรื่องเงิน")}` });
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("#hs-topic")?.value === "ตอนต่อไปของเรื่องเงิน");
    assert.equal(await page.evaluate(() => location.search), "");
    await says(page, "ช่วงทดลองเขียนได้ฟรี 3 สคริปต์");
    await well(page, "trial");
    await shot(page, "trial", PHONE);
    await close();
  },
  "a plan without it: what it does, an example to try, the way to the prices": async () => {
    for (const [at, size, words] of [["/locked", DESK, "ใช้ได้ในแผน PRO และ BUSINESS"], ["/locked-trial", PHONE, "ช่วงทดลองยังไม่รวมหน้านี้"]] as const) {
      const { page, world, close } = await visit({ plan: "FREE" }, { at, size });
      await says(page, words);
      await well(page, "locked");
      await shot(page, "locked", size);
      const before = await page.$eval(".hs-line", (one) => one.textContent);
      await (await page.$$(".hs-two button"))[1].click();
      assert.notEqual(await page.$eval(".hs-line", (one) => one.textContent), before);
      await press(page, "ดูแผนราคา");
      await page.waitForFunction(() => location.pathname === "/pricing");
      assert.equal(await page.evaluate(() => location.search), "?source=hero_script_preview");
      assert.equal((await events(page, "hero_script_upgrade_clicked")).length, 1);
      assert.deepEqual(world.asked, [], "asks the server for nothing");
      await close();
    }
  },
};
for (const size of [[1366, 600], [1180, 800], [1024, 768], [761, 700], [360, 640]] as const) {
  checks[`fits ${size.join("x")}`] = async () => {
    const { page, close } = await visit({}, { size, still: false });
    await well(page, "start");
    await shot(page, "start", size);
    await write(page, TOPIC);
    await press(page, "เขียนสคริปต์ให้เลย");
    await says(page, "บันทึกแล้ว");
    await well(page, "a script");
    await page.evaluate(() => { document.querySelector(".hs-view")!.scrollTop = 0; });
    await shot(page, "draft", size);
    // The last thing on the page is above the bar at the bottom of a phone.
    const [last, floor] = await page.evaluate(() => {
      const view = document.querySelector(".hs-view")!;
      view.scrollTo({ top: view.scrollHeight, behavior: "instant" });
      const nav = document.querySelector(".pk-nav")!.getBoundingClientRect();
      return [Math.max(...[...document.querySelectorAll<HTMLElement>(".hs-guide, .hs-pics, .hs-paper")].map((one) => one.getBoundingClientRect().bottom)), innerWidth <= 760 ? nav.top : innerHeight];
    });
    assert.ok(last <= floor + 1, `the last one ends at ${last}, the floor is ${floor}`);
    await shot(page, "end", size);
    await press(page, "สคริปต์ที่เก็บไว้");
    await page.waitForSelector(".hs-row");
    await well(page, "library");
    await shot(page, "library", size);
    await close();
  };
}

let passed = 0, failed = false;
try {
  const blank = await browser.newPage();
  await blank.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  await blank.goto(`${base}/blank`, { waitUntil: "load" });
  Object.assign(ssr, await serverHtml(blank, ["/hero-script", "/locked", "/locked-trial"]));
  await blank.close();
  const only = process.env.HERO_SCRIPT_ONLY;
  const waiting = Object.entries(checks).filter(([name]) => !only || name.includes(only));
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      try { await next[1](); passed += 1; console.log(`  ok  ${next[0]}`); } catch (error) { failed = true; console.error(`FAIL  ${next[0]}`, error); }
    }
  }));
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
if (failed) process.exit(1);
console.log(`verify-hero-script-look-browser: PASS (${passed} checks)`);
