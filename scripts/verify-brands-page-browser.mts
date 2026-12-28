/**
 * "แบรนด์ของฉัน" of the new look in a real browser, from fixed answers: every state in every window size, and every
 * action. What an action asks the server is compared with what the old page asks for the same action.
 * Run: npm run verify:brands-page-browser   (CLIP_SHOTS=<dir> says where the pictures go, CLIP_ONLY=<words> which checks run)
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { BRAND_SUBTITLE_QUICK_STYLES } from "../src/app/(dashboard)/brands/_components/brand-kit-constants";
import type { BrandPayload, BrandProfile, LibraryResponse } from "../src/app/(dashboard)/brands/_components/types";
import { createBlankBrandProfileSeed } from "../src/lib/brand-profile-seed";
import { createBrandSetupSeed } from "../src/lib/brand-setup";
import { brandSetupDraftKey } from "../src/lib/brand-setup-client-state";
import { VISUAL_FORMATS } from "../src/lib/brand-visual-system";
import { activeStylePacks } from "../src/lib/style-pack-catalog";
import { contrast, focusOrder, land, lettering, openHarness, PATIENCE_MS, shoot, sidewaysScroll, targets, type Answer, type Request } from "./clip-browser-harness.mts";

const SIZES = [[1440, 900], [1366, 600], [390, 844], [360, 740]] as const;
/** The picture of a clip, and samples of subtitles: their letters are drawn, not written. */
const DRAWN = ".bw-print, .bw-sub-s, .bw-seal, .bw-mark";

const harness = await openHarness({
  frame: true,
  view: `
import { useLayoutEffect, useRef } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server.browser";
import { usePathname } from "next/navigation";
import BrandsRoute from "./src/app/(dashboard)/brands/page";
import { BrandLibraryClient } from "./src/app/(dashboard)/brands/_components/BrandLibraryClient";
import { BrandsClosed } from "./src/components/brands/brands-switch";
import { SubtitleFonts } from "./src/components/subtitle-fonts";
const asked = window.__given.over.props;
history.replaceState(null, "", asked.path ?? "/brands");
for (const [key, value] of Object.entries(asked.kept ?? {})) localStorage.setItem(key, value);
const Shown = asked.closed ? () => <BrandsClosed reason={asked.closed} /> : asked.old ? BrandLibraryClient : BrandsRoute;
/** As the live site opens a page: the shared HTML of the server first, taken over by the browser. */
function Hydrated() {
  const place = useRef(null);
  useLayoutEffect(() => {
    if (place.current.childElementCount) return;
    const page = <Shown />;
    window.__serverHtml = place.current.innerHTML = renderToString(page);
    hydrateRoot(place.current, page, { onRecoverableError: (error) => console.error("hydration: " + error) });
  }, []);
  return <div ref={place} style={{ display: "contents" }} />;
}
function View() {
  const path = usePathname();
  useLayoutEffect(() => { document.querySelector("main")?.setAttribute("data-clip-page", ""); });
  if (path !== "/brands") return <p id="elsewhere">{path + location.search}</p>;
  return <><SubtitleFonts />{asked.hydrate ? <Hydrated /> : <Shown />}</>;
}`,
});

// ── The fixed answers ──────────────────────────────────────────────────────

/** Leads to a picture that is in the repo: the server of the harness answers \`/api/\` with JSON only. */
const LOGO = "x/../../../../logo.svg?";
const defaults = (() => {
  const seed = createBlankBrandProfileSeed();
  return { script: { styleId: null, tone: seed.script.tone, analysisNotes: null, sampleText: null }, voice: { provider: "gemini" as const, voiceId: "Kore" }, subtitle: { presetId: null, config: {} }, brandMark: seed.brandMark };
})();
function brand(id: string, name: string, change: (payload: BrandPayload) => void = () => {}, more: Partial<BrandProfile> = {}): BrandProfile {
  const payload = createBrandSetupSeed(defaults, []);
  payload.name = name;
  change(payload);
  return {
    id, name, niche: payload.niche, audience: payload.audience, tone: payload.script.tone, bannedWords: payload.script.bannedWords,
    ctaStyle: payload.script.ctaStyle, language: "th", analysisNotes: null, sampleText: null, activeRevisionNumber: 2, frozen: false,
    legacyVisualFormat: false, updatedAt: "2026-01-01T00:00:00.000Z", draft: { baseRevisionNumber: 2, payload },
    revisions: [{ id: `${id}-r2`, version: 2, payload, createdAt: "2026-01-01T00:00:00.000Z" }], ...more,
  };
}
const three = () => [
  brand("b-1", "ร้านขนมบ้านเรา", (payload) => {
    payload.niche = "ขนมทำเองที่บ้าน";
    payload.audience = "คนที่อยากมีรายได้เสริม";
    payload.visual.palette = ["#FFF3DF", "#1E7A4C", "#FF8A3D"];
    payload.brandMark = { ...payload.brandMark, assetId: LOGO, enabled: true };
    const { preset, effect, textColor, accentColor, shadow, outline } = BRAND_SUBTITLE_QUICK_STYLES[0];
    payload.subtitle = { presetId: null, config: { ...payload.subtitle.config, preset, effect, textColor, accentColor, shadow, outline } };
  }),
  brand("b-2", "เล่าเรื่องเงินให้เข้าใจง่าย", (payload) => {
    payload.niche = "การเงินส่วนตัว";
    payload.visual.palette = ["#0B2545", "#1F6FEB", "#FFD166"];
    payload.visual.defaultBrollSource = "motion";
    payload.visual.motionThemeId = "neon-pulse" as never;
  }),
  brand("b-3", "ช่องท่องเที่ยวต่างจังหวัด", (payload) => { payload.visual.palette = ["#FFFFFF", "#8A3FFC", "#FF5C8A"]; }),
];
const library = (profiles: BrandProfile[], more: Partial<LibraryResponse> = {}): LibraryResponse => ({
  profiles, cap: 5, canCreate: profiles.length < (more.cap ?? 5), availabilitySelectionRequired: false,
  imageAccess: { canUse: true, reason: "eligible", upgradeUrl: "/pricing" }, defaults,
  stylePacks: activeStylePacks().map((pack) => ({ ...pack, sampleImage: `/style-packs/${pack.id}.jpg` })) as never,
  visualFormats: VISUAL_FORMATS.map((format) => ({ ...format, previewUrl: `/brand-visual-formats/${format.id}.webp` })) as never,
  treatmentPresets: [], subtitlePresets: [], brandAssets: [{ id: LOGO, name: "โลโก้ร้าน" }], ...more,
});
const PERSON = {
  id: "person-1", role: "USER", name: "Fixture", plan: "PRO", effectivePlan: "PRO", minuteQuota: true, minutesLimit: 80, minutesUsed: 3,
  newLookAvailable: true, heroScriptAllowed: true, credits: 40, starterAiImageAllowance: { eligible: false },
};
const FREE = { ...PERSON, plan: "FREE", effectivePlan: "FREE", heroScriptAllowed: false };

// ── Opening the page ───────────────────────────────────────────────────────

type World = {
  library: LibraryResponse;
  me?: Record<string, unknown>;
  /** Answers of this check, before the ordinary ones. */
  answer?: (request: Request) => Answer | Promise<Answer> | undefined;
  path?: string;
  /** Kept in this browser from an earlier visit. */
  kept?: Record<string, string>;
  old?: boolean;
  closed?: "suspended" | "feature_off";
  hydrate?: boolean;
  netErrors?: boolean;
  moving?: boolean;
  size?: readonly [number, number];
};
async function openBrands(world: World) {
  const { me = PERSON, path, kept, old, closed, hydrate, netErrors, moving, size } = world;
  const answer = async (request: Request): Promise<Answer> => {
    const own = await world.answer?.(request);
    if (own) return own;
    const { method, path: at } = request;
    if (at === "/api/user/me") return { body: me };
    if (at === "/api/brand-library") return { body: world.library };
    if (at === "/api/brand-library/setup") {
      const { action, profileId, payload } = request.body as { action: string; profileId?: string; payload?: BrandPayload };
      const id = profileId ?? "b-new";
      if (payload) {
        const saved = brand(id, payload.name, (seed) => { Object.assign(seed, payload); }, { activeRevisionNumber: 3 });
        saved.revisions[0].version = 3;
        world.library = library([...world.library.profiles.filter((one) => one.id !== id), saved]);
      }
      return { body: { profileId: id, revisionId: `${id}-r3`, revision: 3, projectId: action === "save" ? null : "project-1" } };
    }
    if (method === "DELETE") {
      world.library = library(world.library.profiles.filter((one) => !at.endsWith(`/${one.id}`)));
      return { body: { ok: true } };
    }
    if (method === "PUT") return { body: { ok: true } };
    if (at === "/api/brand-library/availability") {
      world.library = { ...world.library, availabilitySelectionRequired: false };
      return { body: { ok: true } };
    }
    if (at === "/api/brand-library/preview-quote") return { body: { generationCount: 3 } };
    if (at === "/api/user/brand-assets") return { body: { asset: { id: LOGO, displayName: "ใหม่.png" } } };
    if (at.startsWith("/api/tts") || at.includes("voice")) return { body: { voices: [] } };
    return null;
  };
  const opened = await harness.open("ready", { size, answer, netErrors, moving, props: { path, kept, old, closed, hydrate } });
  /** What was asked that changes something, or costs something. */
  const sent = () => opened.requests.filter(({ method, path: at }) => method !== "GET" && at.startsWith("/api/") && !at.endsWith("preview-quote") && !at.includes("/notifications"));
  const asked = (at: string) => opened.requests.filter((one) => one.path === at).length;
  return { ...opened, world, sent, asked };
}
const stands = (page: Page, state: string) => page.waitForSelector(`[data-brands-page="${state}"]`);
const elsewhere = async (page: Page) => (await page.waitForSelector("#elsewhere"))!.evaluate((node) => node.textContent);
/** Presses what has these words, or this name. The last one: a dialog stands behind the page in the document. */
async function press(page: Page, words: string) {
  const found = await page.waitForFunction((wanted) => {
    const plain = (words: string) => words.replace(/\s+/g, " ").trim();
    const written = (node: HTMLElement) => { const copy = node.cloneNode(true) as HTMLElement; copy.querySelectorAll('[aria-hidden="true"]').forEach((one) => one.remove()); return plain(copy.textContent ?? ""); };
    const named = [...document.querySelectorAll<HTMLElement>("button, a[href], summary, label")].filter((node) => node.checkVisibility() && !(node as HTMLButtonElement).disabled
      && [plain(node.innerText), written(node), node.getAttribute("aria-label")].includes(wanted));
    return named.at(-1) ?? null;
  }, { timeout: PATIENCE_MS }, words).catch((error) => { throw new Error(`"${words}" cannot be pressed`, { cause: error }); });
  await (found as import("puppeteer").ElementHandle<HTMLElement>).evaluate((node) => { node.focus(); node.click(); });
}
const says = (page: Page, words: string) => page.waitForFunction((wanted) => document.querySelector("main")!.innerText.includes(wanted) || document.querySelector("dialog[open]")?.textContent?.includes(wanted), {}, words)
  .catch(async (error) => { throw new Error(`"${words}" is never said`, { cause: error }); });
async function write(page: Page, selector: string, words: string) {
  await page.waitForSelector(`${selector}:not(:disabled)`);
  await page.click(selector, { count: 3 });
  await page.keyboard.press("Backspace");
  await page.keyboard.type(words);
}
const openSection = (page: Page, id: string) => page.$eval(`#bw-h-${id}`, (node) => { if (node.getAttribute("aria-expanded") === "false") (node as HTMLElement).click(); });
const focused = (page: Page) => page.evaluate(() => document.activeElement?.textContent?.trim() || document.activeElement?.tagName);

// ── Every state, as it is seen ─────────────────────────────────────────────

/** Measures with a style that is gone afterwards. */
async function styled<T>(page: Page, css: string, measure: () => Promise<T>) {
  const style = await page.addStyleTag({ content: css });
  try { return await measure(); } finally { await style.evaluate((node) => (node as Element).remove()); }
}
/** The save bar stands over the form. Each is measured without the other, or the letters of the bar count for a field behind it. */
async function contrasts(page: Page) {
  const skip = `${DRAWN}, :disabled`;
  if (!await page.$(".bw-bar")) return contrast(page, skip);
  return [...await styled(page, ".bw-foot { visibility: hidden !important; }", () => contrast(page, `${skip}, .bw-foot`)), ...await contrast(page, `${skip}, .bw-view`)];
}
/** A question covers the bar at the bottom of the phone: that bar is no floor for it. */
const COVERED = "@media (max-width: 760px) { :root:has(dialog[open]) .pk-nav { position: absolute !important; } }";

/** `main`: the state has its one main button. */
async function everyWindow(page: Page, name: string, main = true) {
  for (const [width, height] of SIZES) {
    await page.setViewport({ width, height });
    await land(page);
    await shoot(page, name);
    const whole = width === 1440 || width === 390;
    const found = await styled(page, COVERED, async () => ({
      main: await page.evaluate(() => window.__look.within(".pk-go").length),
      sideways: await sidewaysScroll(page, ".pt"), targets: await targets(page, ".bw-in, .bw-print"), lettering: await lettering(page, DRAWN),
      contrast: whole ? await contrasts(page) : [], focus: whole ? (await focusOrder(page)).problems : [],
    }));
    assert.deepEqual(found, { main: main ? 1 : 0, sideways: [], targets: [], lettering: [], contrast: [], focus: [] }, `${name} at ${width}x${height}`);
  }
}
const seen = (name: string, world: () => World, go: (page: Page) => Promise<unknown>, main = true) => harness.check(`seen: ${name}`, async () => {
  const { page, close } = await openBrands(world());
  await go(page);
  await everyWindow(page, name, main);
  await close();
});

seen("loading", () => ({ library: library(three()), answer: ({ path }) => path === "/api/brand-library" ? "never" : undefined }), (page) => stands(page, "loading"), false);
seen("failed", () => ({ library: library([]), netErrors: true, answer: ({ path }) => path === "/api/brand-library" ? { status: 500, body: { error: "เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง" } } : undefined }), (page) => stands(page, "failed"));
seen("first", () => ({ library: library([]) }), (page) => stands(page, "first"));
seen("view", () => ({ library: library(three()) }), (page) => stands(page, "view"));
seen("view-graphics", () => ({ library: library(three()) }), async (page) => { await stands(page, "view"); await press(page, "เล่าเรื่องเงินให้เข้าใจง่าย"); });
seen("view-free-full", () => ({ library: library(three().slice(0, 1), { cap: 1, canCreate: false, imageAccess: { canUse: false, reason: "payment_required", upgradeUrl: "/pricing" } }), me: FREE }), (page) => stands(page, "view"));
seen("too-many", () => ({ library: library(three().map((one, index) => ({ ...one, frozen: index > 0 })), { cap: 2, canCreate: false, availabilitySelectionRequired: true }) }), async (page) => { await stands(page, "view"); await press(page, "ร้านขนมบ้านเรา"); });
seen("delete", () => ({ library: library(three()) }), async (page) => { await stands(page, "view"); await press(page, "ลบแบรนด์"); await says(page, "ลบแบรนด์นี้ไหม"); }, false);
for (const section of ["name", "picture", "sound", "subtitle", "script"]) {
  seen(`edit-${section}`, () => ({ library: library(three()), path: "/brands?brand=b-1" }), async (page) => { await stands(page, "edit"); await openSection(page, section); await page.waitForSelector(`#bw-s-${section}`); });
}
seen("edit-graphics", () => ({ library: library(three()), path: "/brands?brand=b-2" }), async (page) => { await stands(page, "edit"); await openSection(page, "picture"); await page.waitForSelector("#bw-s-picture canvas"); });
seen("edit-more", () => ({ library: library(three()), path: "/brands?brand=b-1" }), async (page) => {
  await stands(page, "edit");
  await openSection(page, "picture");
  await page.$$eval("#bw-s-picture summary", (all) => all.forEach((one) => (one as HTMLElement).click()));
});
seen("new", () => ({ library: library(three()), path: "/brands?new=1" }), (page) => stands(page, "edit"));
seen("leave", () => ({ library: library(three()), path: "/brands?brand=b-1" }), async (page) => { await stands(page, "edit"); await write(page, "#brand-name", "ชื่อใหม่"); await press(page, "กลับไปดูแบรนด์"); await says(page, "ยังไม่ได้บันทึก"); }, false);
seen("closed", () => ({ library: library([]), closed: "suspended" }), (page) => stands(page, "closed"), false);

// ── Every action asks what the old page asks ───────────────────────────────

/** The same action on both pages, by the words each one uses. */
type Steps = (page: Page) => Promise<unknown>;
function same(name: string, world: () => World, now: Steps, before: Steps, done: (now: Awaited<ReturnType<typeof openBrands>>) => Promise<unknown> = async () => {}) {
  harness.check(`asks the same: ${name}`, async () => {
    const [mine, old] = await Promise.all([openBrands(world()), openBrands({ ...world(), old: true })]);
    await now(mine.page);
    await before(old.page);
    const plain = (requests: Request[]) => requests.map(({ method, path, body }) => ({ method, path, body: body && typeof body === "object" ? { ...body, requestId: "requestId" in body ? "an id" : undefined } : typeof body === "string" ? "a file" : body }));
    const end = Date.now() + PATIENCE_MS;
    while ((!mine.sent().length || !old.sent().length) && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 40));
    await done(mine);
    assert.ok(old.sent().length > 0, "the old page asked something");
    assert.deepEqual(plain(mine.sent()), plain(old.sent()));
    await Promise.all([mine.close(), old.close()]);
  });
}
const editOld = async (page: Page) => { await page.waitForSelector("#brand-name"); await write(page, "#brand-name", "ชื่อใหม่ของร้าน"); };
const editNow = async (page: Page) => { await stands(page, "edit"); await write(page, "#brand-name", "ชื่อใหม่ของร้าน"); };
const one = () => ({ library: library(three()), path: "/brands?brand=b-1" });

same("save a change", one, async (page) => { await editNow(page); await press(page, "บันทึก"); }, async (page) => { await editOld(page); await press(page, "บันทึกสำหรับคลิปใหม่"); }, async ({ page }) => {
  await stands(page, "view");
  await says(page, "บันทึกแบรนด์แล้ว");
  await says(page, "ชื่อใหม่ของร้าน");
  assert.equal(await focused(page), "ชื่อใหม่ของร้าน", "reading goes on at the brand that was saved");
});
same("save and make a clip", one, async (page) => { await editNow(page); await press(page, "บันทึกแล้วสร้างคลิป"); }, async (page) => { await editOld(page); await press(page, "ใช้แบรนด์นี้สร้างคลิป"); }, async ({ page }) => {
  assert.match((await elsewhere(page))!, /project-1/);
});
same("keep as a draft", one, async (page) => { await editNow(page); await press(page, "เก็บเป็นร่าง"); }, async (page) => { await editOld(page); await press(page, "เก็บร่าง"); }, async ({ page }) => {
  await says(page, "บันทึกร่างแล้ว");
  await stands(page, "edit");
});
same("save on the way to the plans", () => ({ ...one(), me: FREE }), async (page) => { await editNow(page); await press(page, "บันทึกแล้วดูแพ็กเกจ"); }, async (page) => { await editOld(page); await press(page, "บันทึกแบรนด์ & อัปเกรดเพื่อสร้างคลิป"); }, async ({ page }) => {
  assert.equal(await elsewhere(page), "/pricing?source=brands");
});
same("make a clip with a brand", () => ({ library: library(three()) }), async (page) => { await stands(page, "view"); await press(page, "สร้างคลิปแบรนด์นี้"); }, async (page) => {
  await page.waitForSelector("text/ร้านขนมบ้านเรา");
  await page.$$eval("button", (all) => all.find((node) => node.textContent?.trim() === "สร้างคลิป")!.click());
}, async ({ page }) => {
  assert.match((await elsewhere(page))!, /project-1/);
});
same("delete", () => ({ library: library(three()) }), async (page) => { await stands(page, "view"); await press(page, "ลบแบรนด์"); await press(page, "ลบเลย"); }, async (page) => { await press(page, "ลบแบรนด์ ร้านขนมบ้านเรา"); await press(page, "ยืนยันลบ"); }, async ({ page }) => {
  await says(page, "ลบ ร้านขนมบ้านเรา ออกจากคลังแล้ว");
  assert.deepEqual(await page.$$eval(".bw-stamp", (all) => all.map((node) => node.lastElementChild!.textContent)), ["เล่าเรื่องเงินให้เข้าใจง่าย", "ช่องท่องเที่ยวต่างจังหวัด"]);
});
same("a clip's look becomes a brand", () => ({
  library: library(three()), path: "/brands?new=1&projectId=project-9&preflightId=pre-9",
  answer: ({ path }) => path === "/api/editor-projects/project-9/visual-context" ? { body: { preflightId: "pre-9", contentDomain: "อาหาร", context: { visualFormatId: "cinematic-realism" } } }
    : path === "/api/brand-library/from-project-look" ? { body: { profileId: "b-9", revisionId: "r-9", revision: 1 } } : undefined,
}), async (page) => { await stands(page, "edit"); await says(page, "กำลังเก็บสไตล์จากคลิปนี้"); await press(page, "บันทึกและใช้กับคลิปนี้"); }, async (page) => { await press(page, "บันทึกและใช้กับคลิปนี้"); }, async ({ page }) => {
  assert.match((await elsewhere(page))!, /project-9/);
});
same("which brands stay", () => ({ library: library(three().map((item) => ({ ...item, frozen: true })), { cap: 1, canCreate: false, availabilitySelectionRequired: true }) }), async (page) => {
  await stands(page, "view");
  await page.$$eval(".bw-matter .bw-ch", (all) => (all[1] as HTMLElement).click());
  await press(page, "ใช้แบรนด์ที่เลือก");
}, async (page) => {
  await page.waitForSelector("text/เล่าเรื่องเงินให้เข้าใจง่าย");
  await press(page, "เล่าเรื่องเงินให้เข้าใจง่าย");
  await press(page, "ยืนยันแบรนด์ที่ใช้ต่อ");
});

harness.check("only a style that is chosen redraws captions a brand saved before", async () => {
  const actions = [
    ["Kanit", undefined], ["สีข้อความซับ #FFE500", undefined], ["เด้งไวรัล", 2], ["คำถามชวนหยุด", 2],
  ] as const;
  for (const [words, look] of actions) {
    const world = one();
    for (const payload of [world.library.profiles[0].draft!.payload, world.library.profiles[0].revisions[0].payload]) delete payload.subtitle.config!.look;
    const { page, sent, close } = await openBrands(world);
    await stands(page, "edit");
    await openSection(page, "subtitle");
    await page.waitForSelector("#bw-s-subtitle");
    await page.$$eval("#bw-s-subtitle summary", (all) => all.forEach((node) => (node as HTMLElement).click()));
    await page.$$eval("#bw-s-subtitle button", (all, wanted) => all.find((node) => node.getAttribute("aria-label") === wanted || (node.querySelector("b") ?? node.lastElementChild ?? node).textContent?.trim() === wanted)!.click(), words);
    await press(page, "เก็บเป็นร่าง");
    await says(page, "บันทึกร่างแล้ว");
    const { payload } = sent()[0].body as { payload: BrandPayload };
    assert.deepEqual([payload.subtitle.config?.look, payload.subtitle.config?.preset], [look, BRAND_SUBTITLE_QUICK_STYLES[0].preset], words);
    await close();
  }
});

// ── What only shows over time ──────────────────────────────────────────────

harness.check("the server's HTML is the old page, and the brands are asked for once", async () => {
  const { page, asked, close } = await openBrands({ library: library(three()), hydrate: true });
  await stands(page, "view");
  await land(page);
  assert.match(await page.evaluate(() => (window as unknown as { __serverHtml: string }).__serverHtml), /กำลังโหลด|animate-spin/, "the old page came first");
  assert.equal(asked("/api/brand-library"), 1);
  await close();
});

harness.check("the first brand: a name, the form, the first save", async () => {
  const { page, sent, close } = await openBrands({ library: library([]) });
  await stands(page, "first");
  assert.equal(await page.$$eval(".bw-pair .bw-print", (all) => all.length), 2, "a clip without and with a brand");
  await page.focus("#brand-first-name");
  await page.keyboard.type("ร้านแรก");
  await page.keyboard.press("Enter");
  await stands(page, "edit");
  assert.equal(await page.$eval("#brand-name", (node) => (node as HTMLInputElement).value), "ร้านแรก");
  assert.equal(await focused(page), "แบรนด์ใหม่");
  await press(page, "บันทึก");
  await stands(page, "view");
  assert.equal((sent()[0].body as { payload: BrandPayload }).payload.name, "ร้านแรก");
  await close();
});

harness.check("deleting the last brand leads to the first visit, and a new start works", async () => {
  const { page, close } = await openBrands({ library: library(three().slice(0, 1)) });
  await stands(page, "view");
  await press(page, "ลบแบรนด์");
  await press(page, "ลบเลย");
  await stands(page, "first");
  await press(page, "เริ่มแบรนด์");
  await stands(page, "edit");
  await close();
});

harness.check("nothing typed is lost: leaving asks, keeps, and offers it again", async () => {
  const { page, close } = await openBrands(one());
  await editNow(page);
  await says(page, "เก็บไว้ในเครื่องแล้ว แต่ยังไม่ได้บันทึก");
  // A link of the frame asks as well.
  await page.click('.pk-nav a[href="/videos"]');
  await says(page, "กลับมาแล้วทำต่อจากเดิม");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  await stands(page, "edit");
  await press(page, "กลับไปดูแบรนด์");
  await press(page, "เก็บไว้แล้วไปต่อ");
  await stands(page, "view");
  await says(page, "มีที่แก้ค้างไว้ในเครื่องนี้");
  await press(page, "แก้แบรนด์");
  assert.equal(await page.$eval("#brand-name", (node) => (node as HTMLInputElement).disabled), true, "first the answer, then the form");
  await press(page, "ทำต่อจากที่ค้าง");
  assert.equal(await page.$eval("#brand-name", (node) => (node as HTMLInputElement).value), "ชื่อใหม่ของร้าน");
  await close();
});

harness.check("a save whose answer was lost is asked again with the same number", async () => {
  let turn = 0;
  const { page, sent, close } = await openBrands({ ...one(), netErrors: true, answer: ({ path }) => path === "/api/brand-library/setup" && (turn += 1) === 1 ? { status: 503, body: { error: "ขาดการเชื่อมต่อ" } } : undefined });
  await editNow(page);
  await press(page, "บันทึก");
  await says(page, "ยังไม่รู้ว่าบันทึก");
  assert.equal(await page.$eval(".bw-bar .pk-go", (node) => (node as HTMLButtonElement).disabled), true, "a second save cannot start");
  await press(page, "ตรวจการบันทึกครั้งก่อน");
  await stands(page, "view");
  const [first, second] = sent();
  assert.deepEqual(second.body, first.body);
  await close();
});

harness.check("a refused save says why, and the words stay", async () => {
  const { page, close } = await openBrands({ ...one(), netErrors: true, answer: ({ path }) => path === "/api/brand-library/setup" ? { status: 409, body: { error: "แบรนด์นี้ถูกแก้จากอีกหน้าหนึ่ง" } } : undefined });
  await editNow(page);
  await press(page, "บันทึก");
  await says(page, "แบรนด์นี้ถูกแก้จากอีกหน้าหนึ่ง");
  assert.equal(await page.$eval("#brand-name", (node) => (node as HTMLInputElement).value), "ชื่อใหม่ของร้าน");
  assert.equal(await page.$$eval("main [role=status]", (all) => all.filter((node) => node.textContent?.includes("ถูกแก้จาก")).length), 1, "said once");
  await close();
});

harness.check("the ways in: ?brand, ?new, a clip to go back to, an unknown brand", async () => {
  const ways: [string, string, string][] = [
    ["/brands?brand=b-2", "edit", "แก้ เล่าเรื่องเงินให้เข้าใจง่าย"], ["/brands?new=1", "edit", "แบรนด์ใหม่"],
    ["/brands?returnProjectId=project-7", "view", "กลับคลิปเดิม"], ["/brands?brand=nobody", "view", "ร้านขนมบ้านเรา"],
  ];
  await Promise.all(ways.map(async ([path, state, words]) => {
    const { page, close } = await openBrands({ library: library(three()), path });
    await stands(page, state);
    await says(page, words);
    if (path.includes("return")) {
      await press(page, "กลับคลิปเดิม คลิปนี้ยังใช้แบรนด์รุ่นเดิม");
      assert.match((await elsewhere(page))!, /project-7/);
    }
    await close();
  }));
});

harness.check("another brand is picked with the keys, and the focus stays on it", async () => {
  const { page, sent, close } = await openBrands({ library: library(three()) });
  await stands(page, "view");
  await page.$$eval(".bw-stamp", (all) => (all[1] as HTMLElement).focus());
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".bw-card h2")?.textContent === "เล่าเรื่องเงินให้เข้าใจง่าย");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-pressed")), "true");
  assert.deepEqual(sent(), [], "looking changes nothing");
  await close();
});

harness.check("a question gives the focus back, and Escape deletes nothing", async () => {
  const { page, sent, close } = await openBrands({ library: library(three()) });
  await stands(page, "view");
  await press(page, "ลบแบรนด์");
  await says(page, "ลบแบรนด์นี้ไหม");
  assert.equal(await focused(page), "เก็บไว้");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.textContent === "ลบแบรนด์");
  assert.deepEqual(sent(), []);
  await close();
});

harness.check("what is chosen is seen on the clip at once", async () => {
  const { page, close } = await openBrands(one());
  await stands(page, "edit");
  const picture = () => page.$eval(".bw-side .bw-print", (node) => node.innerHTML);
  let before = await picture();
  const changes = async (what: string) => {
    await page.waitForFunction((was) => document.querySelector(".bw-side .bw-print")!.innerHTML !== was, {}, before).catch(() => assert.fail(`${what} does not show`));
    before = await picture();
  };
  await page.$eval("#brand-mark-enabled", (node) => (node as HTMLElement).click());
  await changes("the logo");
  await openSection(page, "subtitle");
  await page.waitForSelector(".bw-sub");
  await page.$eval('.bw-sub[aria-pressed="false"]', (node) => (node as HTMLElement).click());
  await changes("the subtitle");
  await page.$eval("#brand-headline-hook-enabled", (node) => (node as HTMLElement).click());
  await changes("the headline");
  await openSection(page, "picture");
  await page.waitForSelector(".bw-pk");
  await page.$eval('.bw-pk[aria-pressed="false"]', (node) => (node as HTMLElement).click());
  await changes("the style");
  await close();
});

harness.check("one section at a time, and the next one gets the focus", async () => {
  const { page, close } = await openBrands({ ...one(), size: [390, 844] });
  await stands(page, "edit");
  for (const next of ["ภาพในคลิป", "เสียงและเพลง", "ซับและพาดหัว", "แนวบทพูด"]) {
    await press(page, `ต่อไป ${next}`);
    await page.waitForFunction((title) => document.activeElement?.querySelector("b")?.textContent === title, {}, next);
    assert.equal(await page.$$eval(".bw-in-sec", (all) => all.length), 1);
    const top = await page.evaluate(() => document.activeElement!.getBoundingClientRect().top - document.querySelector(".bw-view")!.getBoundingClientRect().top);
    assert.ok(top > -2 && top < 200, `the open section begins in sight (${Math.round(top)})`);
  }
  await close();
});

harness.check("nothing moves for a person who wants no movement", async () => {
  const { page, close } = await openBrands({ library: library([]) });
  await stands(page, "first");
  assert.equal(await page.evaluate(() => document.getAnimations().filter((one) => (one.effect as KeyframeEffect).target?.closest(".bw")).length), 0);
  await close();
});

harness.check("a closed page is counted once in either look", async () => {
  for (const hydrate of [false, true]) {
    const { page, close } = await openBrands({ library: library([]), closed: "feature_off", hydrate });
    await stands(page, "closed");
    await land(page);
    assert.equal(await page.evaluate((name) => ((window as unknown as { __events: [string][] }).__events ?? []).filter(([event]) => event === name).length, "locked_preview_viewed"), 1);
    await close();
  }
});

harness.check("this browser kept a draft of a brand from before", async () => {
  const [first] = three();
  const payload = { ...first.draft!.payload!, name: "ชื่อที่ค้างไว้" };
  const { page, close } = await openBrands({ ...one(), kept: { [brandSetupDraftKey("person-1", "b-1", null)]: JSON.stringify({ userId: "person-1", profileId: "b-1", projectId: null, expectedRevision: 2, payload, savedAt: Date.now() }) } });
  await stands(page, "edit");
  await shoot(page, "kept-draft");
  await press(page, "ใช้แบบที่บันทึกแล้ว");
  assert.equal(await page.$eval("#brand-name", (node) => (node as HTMLInputElement).value), first.name);
  await close();
});

await harness.finish();
