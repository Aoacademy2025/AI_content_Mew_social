/**
 * A browser for the finished-clip page, the edit page and their parts, on the sample clips of `fixtures/clip-session.ts`.
 * The calling script says what stands on the page. This file opens it in the four sizes, measures it and takes pictures:
 *
 *   const harness = await openHarness({ frame: true, view: `
 *     import { ClipPage } from "./src/components/clip/clip-page";
 *     const View = ({ session, file, phone }) => <ClipPage session={session} file={file} surface={phone ? "finished_mobile" : "finished_desktop"} parts={…} />;` });
 *   harness.check("ready", async () => {
 *     const { page, close } = await harness.open("ready");
 *     await everySize(page, "ready", { main: true });
 *     await close();
 *   });
 *   await harness.finish();
 *
 * CLIP_SHOTS=<dir> says where the pictures go, CLIP_ONLY=<words> which checks run. Its check of itself: run this file.
 */
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import puppeteer, { type Page } from "puppeteer";
import sharp from "sharp";
import type { ClipSession } from "../src/app/(dashboard)/video-editor/_v2/clip-session-types";
import type { ClipFile, ClipHistory } from "../src/components/clip/clip-props";
import type { ClipSampleName } from "./fixtures/clip-session";
import { bundleStudio, CLERK_ID, studioHtml } from "./studio-browser-harness.mts";

export const CLIP_SIZES = [[1440, 900], [1366, 768], [390, 844], [390, 664]] as const;
/** For what has to happen. It says nothing about how fast: a busy machine needs long for everything. */
export const PATIENCE_MS = 60_000;

const shots = process.env.CLIP_SHOTS || path.join(tmpdir(), "clip-page-shots");
const only = process.env.CLIP_ONLY ? new RegExp(process.env.CLIP_ONLY) : null;

type Body = Record<string, unknown>;
export type Request = { method: string; path: string; query: string; body: unknown };
/** `cut`: the net drops. `never`: no answer. Null: not one of the caller's. A promise holds the answer back. */
export type Answer = { status?: number; body: unknown } | "cut" | "never" | null;
export type Answerer = (request: Request) => Answer | Promise<Answer>;

/** Plain data only: it travels into the browser. What is not named stays. */
export type ClipChange = {
  session?: Partial<Omit<ClipSession, "player">> & { player?: Partial<ClipSession["player"]> };
  file?: Partial<ClipFile>;
  history?: Partial<ClipHistory>;
  /** Whatever the view itself wants to be told. Replaced as a whole. */
  props?: Body;
};

// ── What stands on the page ────────────────────────────────────────────────

/** The sample behind the view. Setters of plain values work; every call is noted; the rest changes with `change`. */
const stage = (view: string) => `
import { createRoot as clipRoot } from "react-dom/client";
import { CLIP_SAMPLES as clipSamples, sampleHistory as clipHistory } from "./scripts/fixtures/clip-session";
import { createFonts as clipFonts } from "./src/components/create/create-font";
import { anuphan as clipFace } from "./src/components/layout/poster/poster-font";
import { DashboardLayout as ClipFrame } from "./src/components/layout/dashboard-layout";
${view}
const { change: clipChange, now: clipNow } = (() => {
  const { sample, frame, over } = window.__given;
  const plain = (value) => {
    if (value instanceof File) return value.name;
    if (typeof value === "function") return "function";
    if (value?.nativeEvent) return "event";
    return value === undefined ? null : JSON.parse(JSON.stringify(value, (key, one) => one instanceof Node ? null : one));
  };
  const to = (value, before) => typeof value === "function" ? value(before) : value;
  const calls = window.__calls = [];
  /** What a setter changes. Rows, pictures and joints are only noted: what becomes of them is the work of other parts. */
  const does = {
    setName: (session, name) => ({ name }),
    setLook: (session, patch) => ({ look: { ...session.look, ...patch } }),
    setHeadline: (session, patch) => ({ headline: { ...session.headline, ...patch } }),
    setLogo: (session, logo) => ({ logo }),
    setMusic: (session, patch) => ({ music: { ...session.music, changed: patch !== null, value: patch ? { ...session.music.value, ...patch } : first.music.value } }),
    setThenMakeFile: (session, thenMakeFile) => ({ thenMakeFile }),
    "player.setTimeMs": ({ player }, ms) => ({ player: { timeMs: to(ms, player.timeMs) } }),
    "player.setPlaying": ({ player }, on) => ({ player: { playing: to(on, player.playing) } }),
    "player.togglePreviewMute": ({ player }) => ({ player: { previewMuted: !player.previewMuted } }),
  };
  const noted = (holder, where, home = "") => Object.fromEntries(Object.entries(holder).map(([key, value]) => [key, typeof value !== "function" ? value : (...given) => {
    calls.push([where + key, ...given.map(plain)]);
    const next = does[home + key]?.(clip.session, ...given);
    if (next) change({ session: next });
    return value(...given);
  }]));
  const made = clipSamples[sample]();
  const first = made.session;
  const history = clipHistory();
  let clip = {
    session: { ...noted(first, ""), player: noted(first.player, "player.", "player."), logoFile: noted(first.logoFile, "logoFile."), restore: first.restore && noted(first.restore, "restore.") },
    file: noted(made.file, "file."),
    history: { ...noted(history, "history."), edits: noted(history.edits, "edits.") },
    props: {},
  };
  const phone = matchMedia("(max-width: 760px)");
  const root = clipRoot(document.getElementById("root"));
  const draw = () => {
    const page = <View {...clip} phone={phone.matches} change={change} />;
    root.render(frame ? <ClipFrame>{page}</ClipFrame> : <div id="part" className={"pk " + clipFace.variable + " " + clipFonts}>{page}</div>);
  };
  const change = ({ session = {}, file, history, props }) => {
    clip = {
      session: { ...clip.session, ...session, player: { ...clip.session.player, ...session.player } },
      file: { ...clip.file, ...file }, history: { ...clip.history, ...history }, props: props ?? clip.props,
    };
    draw();
  };
  phone.addEventListener("change", draw);
  change(over);
  return { change, now: () => plain(clip) };
})();
window.__change = clipChange;
window.__now = clipNow;
const tree = null;`;

/** The clip pages are pages of the new look that are redrawn as a whole. */
const REDRAWN = { "@/lib/studio-look": `export * from "./src/lib/studio-look"; export const isRedrawnPage = () => true;` };
const PERSON = { id: "person-1", role: "USER", name: "Fixture", plan: "PRO", effectivePlan: "PRO", minuteQuota: true, minutesLimit: 80, minutesUsed: 3, newLookAvailable: true };
/** What the frame round the page asks. The caller's own answers go first. */
const FRAME_ANSWERS: Record<string, unknown> = {
  "/api/user/me": PERSON,
  "/api/videos/jobs/active": { making: [], ready: [], failed: [], files: [] },
  "/api/updates": { currentVersion: "v1", unreadCount: 0, unreadStyleDropCount: 0, attentionUpdate: null },
  "/api/convert/first-clip": { show: false },
  "/api/notifications": [],
  "/api/telemetry": {},
};

// ── The real fonts, once for all pages ─────────────────────────────────────

/** Google's font files through this server: asked for once, and three times when the net is bad. */
async function realFonts(userAgent: string) {
  const link = /https:\/\/fonts\.googleapis\.com[^"]+/.exec(studioHtml(""))![0];
  const load = async (url: string) => {
    for (let turn = 1; ; turn += 1) {
      try {
        const answer = await fetch(url, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(20_000) });
        if (!answer.ok) throw new Error(`${answer.status} for ${url}`);
        return Buffer.from(await answer.arrayBuffer());
      } catch (error) {
        if (turn === 3) throw new Error("the fonts of the page did not load: nothing can be measured", { cause: error });
      }
    }
  };
  const files: string[] = [];
  const css = (await load(link)).toString("utf8").replace(/url\((https:[^)]+)\)/g, (_, url: string) => `url(/font/${files.push(url) - 1})`);
  const kept = new Map<string, Promise<Buffer>>();
  return {
    css,
    html: studioHtml("").replace(link, "/fonts.css"),
    file: (index: string) => {
      if (!kept.has(index)) kept.set(index, load(files[Number(index)]));
      return kept.get(index)!;
    },
  };
}

/** Reading, the headline, the main button. */
const FACES = ["400 16px Anuphan", "700 16px Anuphan", "700 16px Mitr", "600 16px Kanit", "700 16px Kanit", "800 16px Kanit"];

/** A second of silence: the music of the samples is no file. */
const SILENCE = (() => {
  const wav = Buffer.alloc(44 + 8_000, 128);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + 8_000, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8_000, 24); wav.writeUInt32LE(8_000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write("data", 36); wav.writeUInt32LE(8_000, 40);
  return wav;
})();
const TYPES: Record<string, string> = { ".mp4": "video/mp4", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".mp3": "audio/mpeg" };

// ── Opening a page ─────────────────────────────────────────────────────────

export type HarnessOptions = {
  /**
   * Source (tsx, imports from the root of the repo) that makes `View`, a component that gets
   * `{ session, file, history, phone, props, change }`. Stand-ins for parts of other tasks belong in here.
   */
  view: string;
  /** The page stands in the frame of the studio, with its top bar and the bar of a phone. For whole pages; a part stands on plain paper. */
  frame?: boolean;
  /** Modules replaced for this check only (see `bundleStudio`). */
  stubs?: Record<string, string>;
};
export type OpenOptions = ClipChange & {
  size?: readonly [number, number];
  /** Other than the harness says. */
  frame?: boolean;
  /** Movement runs. Without it the person wants none. */
  moving?: boolean;
  /** The caller's own server. What nobody answers is an error in the browser. */
  answer?: Answerer;
  /** Requests may fail: the browser's own lines about it are no fault. */
  netErrors?: boolean;
  /** A second tab of the same browser: this page's storage and server. Its requests are among that page's. */
  beside?: Page;
};
export type OpenClip = {
  page: Page;
  /** Everything `/api/` was asked, in order. */
  requests: Request[];
  change: (next: ClipChange) => Promise<void>;
  /** The functions of the session, the file and the history that were called: `["setName", "…"]`, `["file.press"]`, `["edits.setRowText", 2, "…"]`. */
  calls: (name?: string) => Promise<unknown[][]>;
  /** The clip as the view has it now, without its functions. */
  now: () => Promise<{ session: ClipSession; file: ClipFile; history: ClipHistory }>;
  /** Fails when the browser reported an error. */
  close: () => Promise<void>;
};

export async function openHarness({ view, frame = false, stubs = {} }: HarnessOptions) {
  mkdirSync(shots, { recursive: true });
  const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required"] });
  const userAgent = (await browser.userAgent()).replace("Headless", "");
  const [{ appJs, appCss }, fonts] = await Promise.all([bundleStudio(stage(view), { ...REDRAWN, ...stubs }), realFonts(userAgent)])
    .catch(async (error) => { await browser.close(); throw error; });

  const worlds = new Map<string, { answer?: Answerer; requests: Request[] }>();
  async function serve(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://x");
    const { pathname } = url;
    const send = (type: string, body: string | Buffer, status = 200, more = {}) => { res.writeHead(status, { "Content-Type": type, ...more }); res.end(body); };
    if (pathname === "/app.css") return send("text/css", `${appCss}\n#part{min-height:100vh;background:var(--pk-paper)}`);
    if (pathname === "/app.js") return send("text/javascript", appJs);
    if (pathname === "/fonts.css") return send("text/css", fonts.css);
    if (pathname.startsWith("/font/")) return send("font/woff2", await fonts.file(pathname.slice(6)));
    // One connection for each request: on a used one the browser quietly sends a request that was cut a second time.
    res.setHeader("Connection", "close");
    if (pathname.startsWith("/api/")) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const raw = Buffer.concat(chunks).toString("utf8");
      const json = req.headers["content-type"]?.includes("json");
      const request: Request = { method: req.method ?? "GET", path: pathname, query: url.search, body: raw && json ? JSON.parse(raw) : raw || null };
      const world = worlds.get(/case=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
      if (pathname !== "/api/telemetry") world?.requests.push(request);
      const answer = await world?.answer?.(request) ?? (pathname in FRAME_ANSWERS ? { body: FRAME_ANSWERS[pathname] } : null);
      if (answer === "never") return;
      if (answer !== "cut" && pathname === "/api/user/me") assert.notEqual((answer?.body as Body | undefined)?.id, CLERK_ID, "the id of the database is not Clerk's");
      if (answer === "cut") return void res.destroy();
      if (answer && Buffer.isBuffer(answer.body)) return send("image/png", answer.body, answer.status);
      return send("application/json", JSON.stringify(answer ? answer.body : { error: "nobody answers this" }), answer ? answer.status : 404);
    }
    const type = TYPES[path.extname(pathname)];
    if (!type) return send("text/html;charset=utf-8", fonts.html);
    const file = path.join("public", pathname);
    if (!existsSync(file)) return type === "audio/mpeg" ? send("audio/wav", SILENCE) : send("text/plain", "", 404);
    const whole = readFileSync(file);
    // A clip can only be wound to a moment when the server gives parts of it.
    const from = /^bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1];
    if (from === undefined) return send(type, whole);
    return send(type, whole.subarray(Number(from)), 206, { "Accept-Ranges": "bytes", "Content-Range": `bytes ${from}-${whole.length - 1}/${whole.length}` });
  }
  const server = createServer((req, res) => { void serve(req, res).catch((error) => { console.error(error); res.destroy(); }); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;

  let count = 0;
  /** What went wrong in the browser during the check that runs: told when it fails. */
  const troubles = new AsyncLocalStorage<string[]>();

  async function open(sample: ClipSampleName, options: OpenOptions = {}): Promise<OpenClip> {
    const id = String(count += 1);
    const { size = CLIP_SIZES[0], frame: framed = frame, moving, answer, netErrors, beside, ...over } = options;
    const requests: Request[] = [];
    worlds.set(id, { answer, requests });
    const context = beside?.browserContext() ?? await browser.createBrowserContext();
    if (!beside) await context.setCookie({ name: "case", value: id, domain: "127.0.0.1", path: "/" });
    const page = await context.newPage();
    page.setDefaultTimeout(PATIENCE_MS);
    const problems: string[] = [];
    const trouble = troubles.getStore();
    const note = (problem: string) => { problems.push(problem); trouble?.push(problem); };
    page.on("pageerror", (error) => note(String(error)));
    page.on("error", (error) => note(`the page crashed: ${String(error)}`));
    page.on("console", (message) => {
      if (message.type() !== "error" && message.type() !== "warn") return;
      if (netErrors && message.text().startsWith("Failed to load resource")) return;
      note([message.text(), message.location().url].filter(Boolean).join(" at "));
    });
    await page.setViewport({ width: size[0], height: size[1] });
    // Every page has the focus, also when another one was opened after it.
    await (await page.createCDPSession()).send("Emulation.setFocusEmulationEnabled", { enabled: true });
    if (!moving) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    // tsx wraps named functions in a helper the page does not have.
    await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
    await page.evaluateOnNewDocument(toolbox);
    await page.evaluateOnNewDocument((given) => {
      localStorage.setItem("studio-look-available", "1");
      window.__given = given;
    }, { sample, frame: framed, over });
    await page.goto(`${base}/clip/sample-clip`, { waitUntil: "load" });
    await page.waitForFunction(() => window.__look.roots().length > 0);
    // Without the page's own letters every width is wrong, and nothing would say so.
    assert.deepEqual(await page.evaluate((faces) => Promise.all(faces.map(async (face) => (await document.fonts.load(face, "กa").catch(() => [])).length > 1)), FACES), FACES.map(() => true), `these fonts are there: ${FACES.join(", ")}`);
    await land(page);
    return {
      page,
      requests,
      change: async (next) => { await page.evaluate((change) => window.__change(change), next); await land(page); },
      calls: (name) => page.evaluate((wanted) => window.__calls.filter(([called]) => !wanted || called === wanted), name),
      now: () => page.evaluate(() => window.__now()) as ReturnType<OpenClip["now"]>,
      close: async () => {
        assert.deepEqual(problems, [], "errors in the browser");
        worlds.delete(id);
        await (beside ? page : context).close();
      },
    };
  }

  const checks: [string, () => Promise<void>][] = [];
  /** Runs the checks, three pages at a time, says what failed and ends the process. */
  async function finish(): Promise<never> {
    const queue = checks.filter(([name]) => !only || only.test(name));
    const failures: string[] = [];
    let passed = 0;
    const work = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [name, run] = next;
        const trouble: string[] = [];
        try {
          await troubles.run(trouble, run);
          passed += 1;
          console.log(`  ok  ${name}`);
        } catch (error) {
          failures.push(name);
          const said = error instanceof Error ? [error.message, error.cause instanceof Error ? error.cause.message : ""] : [String(error)];
          console.error([`FAIL  ${name}`, ...said, ...trouble.slice(0, 5).map((one) => `in the browser: ${one}`)].filter(Boolean).join("\n") + "\n");
        }
      }
    };
    await Promise.all([work(), work(), work()]);
    if (!passed && !failures.length) failures.push("no check has this name");
    await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 3_000))]);
    server.close();
    console.log(`\n${failures.length ? "FAILED" : "PASS"}: ${passed} checks, ${failures.length} failed. Pictures: ${shots}`);
    process.exit(failures.length ? 1 : 0);
  }
  return { open, check: (name: string, run: () => Promise<void>) => { checks.push([name, run]); }, finish };
}

// ── What the measuring needs in the page ───────────────────────────────────

type Run = { text: string; color: number[]; node: Element; boxes: () => DOMRect[] };
type Toolbox = {
  /** What is looked at: an open modal sheet alone, else the page (`data-clip-page`) or the part, without the frame. */
  roots: () => Element[];
  within: (selector: string, skip?: string) => HTMLElement[];
  shown: (node: Element) => boolean;
  /** The words of the page, without the poster lettering (drawn three times, checked with the kit) and words for readers only. */
  texts: (skip?: string) => { text: Text; parent: HTMLElement; content: string }[];
  /** Everything with words in it that is drawn, with its colour. */
  runs: (skip?: string) => Run[];
  called: (node: Element) => string;
  /** The part of the window that no bar of the frame covers. */
  room: () => { top: number; floor: number };
  /** What is drawn over the middle of the node, or "" when it can be pressed there. */
  over: (node: Element, x?: number, y?: number) => string;
  /** Remembers how far everything is wound. The answer puts it back. */
  place: () => () => void;
};
declare global {
  interface Window {
    __given: unknown;
    __calls: unknown[][];
    __change: (next: ClipChange) => void;
    __now: () => unknown;
    __look: Toolbox;
    __runs: Map<number, Run>;
    __tabbed: { node: Element; look: string }[];
  }
}

function toolbox() {
  const shown = (node: Element) => {
    if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    for (let box: Element | null = node; box; box = box.parentElement) {
      if (box instanceof HTMLElement && box.offsetWidth <= 1 && box.offsetHeight <= 1 && getComputedStyle(box).overflow !== "visible") return false;
    }
    return true;
  };
  const roots = () => {
    const sheet = [...document.querySelectorAll("dialog:modal, [role=dialog][aria-modal=true]")].pop();
    const found = sheet ?? document.querySelector("[data-clip-page]") ?? document.querySelector("#part");
    return found ? [found] : [];
  };
  const within = (selector: string, skip?: string) => roots().flatMap((root) => [...root.querySelectorAll<HTMLElement>(selector)])
    .filter((node) => shown(node) && !(skip && node.closest(skip)));
  const texts = (skip?: string) => roots().flatMap((root) => {
    const found: ReturnType<Toolbox["texts"]> = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let text = walk.nextNode() as Text | null; text; text = walk.nextNode() as Text | null) {
      const parent = text.parentElement!;
      const content = text.data.replace(/\s+/g, " ").trim();
      if (content && shown(parent) && !parent.closest(".pk-tt, script, style, option, textarea") && !(skip && parent.closest(skip))) found.push({ text, parent, content });
    }
    return found;
  });
  const brush = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const colorOf = (node: Element, pseudo?: string) => {
    const style = getComputedStyle(node, pseudo);
    brush.clearRect(0, 0, 1, 1);
    brush.fillStyle = style.webkitTextFillColor;
    brush.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = brush.getImageData(0, 0, 1, 1).data;
    let seen = alpha / 255 * (pseudo ? Number(style.opacity) : 1);
    for (let box: Element | null = node; box; box = box.parentElement) seen *= Number(getComputedStyle(box).opacity);
    return [red, green, blue, seen];
  };
  const runs = (skip?: string): Run[] => [
    ...texts(skip).map(({ text, parent, content }) => ({
      text: content, color: colorOf(parent), node: parent,
      boxes: () => { const range = document.createRange(); range.selectNodeContents(text); return [...range.getClientRects()]; },
    })),
    ...(within("input:not([type=radio], [type=checkbox], [type=range], [type=file], [type=color]), textarea, select", skip) as HTMLInputElement[])
      .filter((node) => node.value || node.placeholder)
      .map((node) => ({ text: node.value || node.placeholder, color: colorOf(node, node.value ? undefined : "::placeholder"), node, boxes: () => [node.getBoundingClientRect()] })),
  ];
  const called = (node: Element) => {
    const words = node.getAttribute("aria-label") || (node as HTMLElement).innerText || (node as HTMLInputElement).labels?.[0]?.innerText || node.getAttribute("title") || "";
    return `"${words.replace(/\s+/g, " ").trim().slice(0, 60) || `<${node.tagName.toLowerCase()} class="${node.getAttribute("class") ?? ""}">`}"`;
  };
  const room = () => {
    const nav = document.querySelector(".pk-nav");
    return {
      top: document.querySelector(".pk-top")?.getBoundingClientRect().bottom ?? 0,
      floor: nav && getComputedStyle(nav).position === "fixed" ? nav.getBoundingClientRect().top : window.innerHeight,
    };
  };
  const over = (node: Element, x = .5, y = .5) => {
    const box = node.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y);
    if (!top || node.contains(top)) return "";
    // Away from the middle a slanted shape may leave its corners to what stands behind it.
    if (top.contains(node) && !(x === .5 && y === .5)) return "";
    return `<${top.tagName.toLowerCase()} class="${top.getAttribute("class") ?? ""}">`;
  };
  const place = () => {
    const places = [...document.querySelectorAll("*")].filter((node) => node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)
      .map((node) => [node, node.scrollTop, node.scrollLeft] as const);
    return () => { for (const [node, top, left] of places) node.scrollTo({ top, left, behavior: "instant" }); };
  };
  window.__look = { roots, within, shown, texts, runs, called, room, over, place };
}

// ── Measuring ──────────────────────────────────────────────────────────────

/** Everything has landed, the letters and pictures are there, and the page was drawn with them. */
export const land = (page: Page) => page.evaluate(async () => {
  const drawn = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await drawn();
  await document.fonts.ready;
  for (const animation of document.getAnimations()) {
    if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
  }
  await Promise.all([...document.images].filter((image) => image.loading !== "lazy" || image.complete).map((image) => image.decode().catch(() => {})));
  await drawn();
});

/** Every film stands still at this moment. For pictures that must be the same each time. */
export const wind = (page: Page, ms: number) => page.evaluate((seconds) => Promise.all([...document.querySelectorAll("video")].map(async (video) => {
  video.pause();
  if (video.readyState < 1) await new Promise((resolve) => { video.addEventListener("loadedmetadata", resolve, { once: true }); video.addEventListener("error", resolve, { once: true }); });
  if (video.error || video.currentTime === seconds) return;
  await new Promise((resolve) => { video.addEventListener("seeked", resolve, { once: true }); video.currentTime = seconds; });
})).then(() => {}), ms / 1_000);

export async function shoot(page: Page, name: string) {
  const { width, height } = page.viewport()!;
  await land(page);
  await page.screenshot({ path: path.join(shots, `${width}x${height}-${name}.png`) as `${string}.png` });
}

/** `mayScroll`: strips that are meant to be pushed sideways. */
export const sidewaysScroll = (page: Page, mayScroll = "") => page.evaluate((may) => {
  const { roots, called, texts } = window.__look;
  const wrong: string[] = [];
  const extra = document.documentElement.scrollWidth - window.innerWidth;
  if (extra > 0) wrong.push(`the page is ${extra}px wider than the window`);
  for (const node of roots().flatMap((root) => [root, ...root.querySelectorAll("*")])) {
    if (may && node.closest(may)) continue;
    const more = node.scrollWidth - node.clientWidth;
    if (node.clientWidth && more > 1 && /auto|scroll/.test(getComputedStyle(node).overflowX)) wrong.push(`${called(node)} scrolls sideways by ${more}px`);
  }
  for (const { text, parent, content } of texts()) {
    if (may && parent.closest(may)) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const box = range.getBoundingClientRect();
    if (box.width > 1 && (box.right > window.innerWidth + 1 || box.left < -1)) wrong.push(`"${content}" leaves the window`);
  }
  return [...new Set(wrong)];
}, mayScroll);

const PRESSED = "button, a[href], input:not([type=hidden]), select, textarea, summary, [contenteditable=true], [tabindex='0'], "
  + ["button", "slider", "radio", "checkbox", "switch", "tab", "option", "menuitem"].map((role) => `[role=${role}]`).join(", ");

/** Everything that can be pressed is 44 px high and wide, can be brought into the window, and nothing lies over it. */
export const targets = (page: Page, skip = "") => page.evaluate(([pressed, not]) => {
  const { called, over, place, room, roots, shown } = window.__look;
  const wrong: string[] = [];
  const back = place();
  const all = roots().flatMap((root) => [...root.querySelectorAll(pressed)]).filter((node) => !(not && node.closest(not)))
    // The label is pressed for a small or hidden field.
    .map((node) => node instanceof HTMLInputElement && /radio|checkbox|file|range|color/.test(node.type) && node.labels?.[0] || node);
  for (const node of new Set(all)) {
    if (!shown(node)) continue;
    node.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const box = node.getBoundingClientRect();
    const { top, floor } = room();
    if (box.width < 43.5 || box.height < 43.5) wrong.push(`${called(node)} is ${Math.round(box.width)} x ${Math.round(box.height)}`);
    const fits = box.height <= floor - top && box.width <= window.innerWidth;
    if (fits && (box.top < top - 1 || box.bottom > floor + 1 || box.left < -1 || box.right > window.innerWidth + 1)) wrong.push(`${called(node)} cannot be brought into the window`);
    for (const [x, y] of [[.5, .5], [.08, .5], [.92, .5], [.5, .15], [.5, .85]]) {
      const above = over(node, x, y);
      if (above) wrong.push(`${called(node)} is covered by ${above}`);
    }
  }
  back();
  return [...new Set(wrong)];
}, [PRESSED, skip]);

/** Letters of 16 px and more, and no word that breaks in its middle. */
export const lettering = (page: Page, skip = "") => page.evaluate((not) => {
  const { called, texts, within } = window.__look;
  const wrong: string[] = [];
  const split = new Intl.Segmenter("th", { granularity: "word" });
  for (const { text, parent, content } of texts(not)) {
    const size = parseFloat(getComputedStyle(parent).fontSize);
    if (size < 16) wrong.push(`"${content}" is ${size}px`);
    const range = document.createRange();
    for (const word of split.segment(text.data)) {
      if (!word.isWordLike) continue;
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word.segment.length);
      const lines = new Set([...range.getClientRects()].filter((box) => box.width > 1).map((box) => Math.round(box.top / 6)));
      if (lines.size > 1) wrong.push(`"${word.segment}" is broken in the middle`);
    }
  }
  for (const field of within("input:not([type=radio], [type=checkbox], [type=range], [type=file], [type=color]), textarea, select", not)) {
    const size = parseFloat(getComputedStyle(field).fontSize);
    if (size < 16) wrong.push(`the field ${called(field)} is ${size}px`);
  }
  return [...new Set(wrong)];
}, skip);

/**
 * The one main button (`.pk-go`) stands on the first screen as the page is now, not wound, covered by nothing.
 * `main` false: this state has none.
 */
export const firstScreen = (page: Page, main: boolean, selector = ".pk-go") => page.evaluate(([wanted, which]) => {
  const { called, over, room, within } = window.__look;
  const found = within(which as string);
  if (found.length !== (wanted ? 1 : 0)) return [`${found.length} main buttons${found.length ? `: ${found.map(called).join(", ")}` : ""}, there must be ${wanted ? "one" : "none"}`];
  return found.flatMap((node) => {
    const box = node.getBoundingClientRect();
    const { top, floor } = room();
    if (box.top < top - 1 || box.bottom > floor + 1 || box.left < -1 || box.right > window.innerWidth + 1) {
      return [`${called(node)} is not on the first screen (${Math.round(box.top)} to ${Math.round(box.bottom)}, the screen is ${Math.round(top)} to ${Math.round(floor)})`];
    }
    const above = over(node);
    return above ? [`${called(node)} is covered by ${above}`] : [];
  });
}, [main, selector] as const);

/**
 * Presses Tab from the start of the page until it leaves it. `order`: the names of what had the focus, one after the
 * other. `problems`: what shows no focus, has it out of sight, or is never reached. One step on the page itself, as when a
 * part that had the focus goes away, is not the end yet.
 */
export async function focusOrder(page: Page, skip = ""): Promise<{ order: string[]; problems: string[] }> {
  const back = await page.evaluateHandle(() => window.__look.place());
  await page.evaluate(() => {
    window.__tabbed = [];
    const start = document.createElement("span");
    start.id = "tab-start";
    start.tabIndex = -1;
    start.style.position = "fixed";
    window.__look.roots()[0].prepend(start);
    start.focus({ preventScroll: true });
  });
  const problems: string[] = [];
  let nowhere = false;
  for (let turn = 0; turn < 600; turn += 1) {
    await page.keyboard.press("Tab");
    const seen = await page.evaluate(([not, before]) => {
      document.querySelector("#tab-start")?.remove();
      const { called, room, roots } = window.__look;
      const ring = (node: Element) => [node, node.parentElement!].flatMap((one) => [undefined, "::before", "::after"].map((pseudo) => {
        const style = getComputedStyle(one, pseudo);
        const line = style.outlineStyle === "none" ? "" : `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`;
        return [line, style.boxShadow, style.borderColor, style.borderWidth, style.backgroundColor, style.textDecorationLine, style.textDecorationThickness].join("|");
      })).join("\n");
      const wrong: string[] = [];
      const last = window.__tabbed.at(-1);
      // The one before has lost it: what looks the same with and without the focus shows nothing.
      if (!before && last && last.node !== document.activeElement && ring(last.node) === last.look) wrong.push(`${called(last.node)} does not show that it has the focus`);
      const node = document.activeElement;
      if (!before && (!node || node === document.body)) return { wrong, over: false, nowhere: true };
      if (!node || !roots().some((root) => root.contains(node)) || window.__tabbed.some((one) => one.node === node)) return { wrong, over: true, nowhere: false };
      window.__tabbed.push({ node, look: ring(node) });
      const box = node.getBoundingClientRect();
      const { top, floor } = room();
      if (!(not && node.closest(not)) && window.__look.shown(node) && (box.bottom < top + 1 || box.top > floor - 1)) wrong.push(`${called(node)} has the focus out of sight`);
      return { wrong, over: false, nowhere: false };
    }, [skip, nowhere] as const);
    ({ nowhere } = seen);
    problems.push(...seen.wrong);
    if (seen.over) break;
  }
  const { order, missed } = await page.evaluate(([pressed, not]) => {
    const { called, within } = window.__look;
    const reached = new Set(window.__tabbed.map((one) => one.node));
    (document.activeElement as HTMLElement | null)?.blur?.();
    const kind = (node: Element) => node instanceof HTMLInputElement && node.type === "radio" ? `radio ${node.name}` : node.getAttribute("role");
    const missed = within(pressed, not).filter((node) => {
      if (reached.has(node) || (node as HTMLButtonElement).disabled || node.closest("[inert]")) return false;
      // Of a group with arrow keys only one is a stop.
      const group = kind(node);
      if (/^(radio|tab|option|menuitem)/.test(group ?? "")) return ![...reached].some((other) => kind(other) === group && (group!.startsWith("radio ") || other.parentElement?.parentElement?.contains(node)));
      return true;
    });
    return { order: [...reached].map((node) => called(node).slice(1, -1)), missed: missed.map((node) => `${called(node)} is never reached with Tab`) };
  }, [PRESSED, skip]);
  await back.evaluate((putBack) => putBack());
  await back.dispose();
  return { order, problems: [...new Set([...problems, ...missed])] };
}

// ── Contrast, as it is painted ─────────────────────────────────────────────

const inked = (rule: string) => ["", "::before", "::after", "::placeholder"].map((part) => `html${rule} *${part}`).join(",");
const INK = `${inked("[data-ink]")}{transition:none!important;animation-play-state:paused!important;caret-color:transparent!important}
${inked("[data-ink=on]")}{-webkit-text-fill-color:#f0f!important}
${inked("[data-ink=off]")}{-webkit-text-fill-color:transparent!important}`;

const light = ([red, green, blue]: number[]) => {
  const [r, g, b] = [red, green, blue].map((value) => value / 255).map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
};
const contrastOf = (one: number[], two: number[]) => {
  const [low, high] = [light(one), light(two)].sort((a, b) => a - b);
  return (high + .05) / (low + .05);
};

/**
 * The colour of every text against what is really painted behind its letters: slanted plates, pictures and see-through
 * colours included. The page is photographed twice, with its letters in magenta and without them: where the two differ
 * is a letter, and the second one shows its ground. Winds through the page until every text was seen.
 * `skip`: words that belong to the clip and not to the page.
 */
export async function contrast(page: Page, skip = "", least = 4.5): Promise<string[]> {
  const wrong: string[] = [];
  const back = await page.evaluateHandle(() => window.__look.place());
  await page.evaluate(([css, not]) => {
    for (const video of document.querySelectorAll("video")) if (!video.paused) { video.dataset.ran = ""; video.pause(); }
    window.__runs = new Map(window.__look.runs(not).map((run, id) => [id, run]));
    const style = document.createElement("style");
    style.id = "ink";
    style.textContent = css;
    document.head.append(style);
  }, [INK, skip]);
  const photo = async (ink: "on" | "off") => {
    await page.evaluate((state) => { document.documentElement.dataset.ink = state; return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))); }, ink);
    return sharp(await page.screenshot({ captureBeyondViewport: false, optimizeForSpeed: true })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  };
  const measure = async (sought: number | null) => {
    const inView = await page.evaluate(() => {
      const { top, floor } = window.__look.room();
      return [...window.__runs].map(([id, run]) => ({
        id, text: run.text, color: run.color,
        boxes: run.boxes().map((box) => [Math.max(0, box.left), Math.max(top, box.top), Math.min(window.innerWidth, box.right), Math.min(floor, box.bottom)].map(Math.round))
          .filter(([left, up, right, down]) => right > left && down > up),
      })).filter((run) => run.boxes.length);
    });
    const [on, off] = [await photo("on"), await photo("off")];
    const done: number[] = [];
    for (const { id, text, color: [red, green, blue, seen], boxes } of inView) {
      const letters: { share: number; ground: number[] }[] = [];
      for (const [left, up, right, down] of boxes) for (let y = up; y < down; y += 1) for (let x = left; x < right; x += 1) {
        const at = (y * off.info.width + x) * 3;
        const [r, g, b] = [off.data[at], off.data[at + 1], off.data[at + 2]];
        const painted = Math.abs(on.data[at] - r) + Math.abs(on.data[at + 1] - g) + Math.abs(on.data[at + 2] - b);
        const share = painted / (510 - r + g - b || 1);
        if (share > .04) letters.push({ share, ground: [r, g, b] });
      }
      if (!letters.length) continue;
      done.push(id);
      const full = letters.reduce((most, { share }) => Math.max(most, share), 0);
      // The edges of a letter are half letter and half ground. A twentieth may be a letter of the line beside it.
      const all = letters.filter(({ share }) => share > full / 2)
        .map(({ ground }) => contrastOf(ground.map((value, channel) => value + ([red, green, blue][channel] - value) * seen), ground)).sort((a, b) => a - b);
      const worst = all[Math.floor(all.length / 20)];
      if (worst < least - .005) wrong.push(`"${text.slice(0, 60)}" has a contrast of ${worst.toFixed(2)}`);
    }
    if (sought !== null && !done.includes(sought)) {
      done.push(sought);
      wrong.push(`"${await page.evaluate((id) => window.__runs.get(id)!.text.slice(0, 60), sought)}" is there but cannot be seen`);
    }
    // Brings the next one into the window.
    return page.evaluate((ids) => {
      ids.forEach((id) => window.__runs.delete(id));
      const next = window.__runs.keys().next();
      if (next.done) return null;
      window.__runs.get(next.value)!.node.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      return next.value;
    }, done);
  };
  try {
    for (let sought = await measure(null); sought !== null;) sought = await measure(sought);
  } finally {
    await back.evaluate((putBack) => {
      delete document.documentElement.dataset.ink;
      document.querySelector("#ink")?.remove();
      putBack();
      for (const video of document.querySelectorAll<HTMLVideoElement>("video[data-ran]")) { delete video.dataset.ran; void video.play().catch(() => {}); }
    });
    await back.dispose();
    await land(page);
  }
  return [...new Set(wrong)];
}

// ── All of it ──────────────────────────────────────────────────────────────

export type Measures = {
  /** This state has its one main button, or none. Left out: not looked at (a part without one). */
  main?: boolean;
  /** Words and buttons that belong to the clip itself, not to the page. */
  skip?: string;
  /** Strips that are meant to be pushed sideways. */
  mayScroll?: string;
};

/** Everything that is wrong in the window as it is, by what was looked at. */
export async function measure(page: Page, { main, skip, mayScroll }: Measures = {}): Promise<Record<string, string[]>> {
  await land(page);
  const found: Record<string, string[]> = {
    first: main === undefined ? [] : await firstScreen(page, main),
    sideways: await sidewaysScroll(page, mayScroll),
    targets: await targets(page, skip),
    lettering: await lettering(page, skip),
    contrast: await contrast(page, skip),
    focus: (await focusOrder(page, skip)).problems,
  };
  return Object.fromEntries(Object.entries(found).filter(([, problems]) => problems.length));
}

/** The state in all four sizes: nothing is wrong, and a picture of each. */
export async function everySize(page: Page, name: string, measures: Measures = {}) {
  for (const [width, height] of CLIP_SIZES) {
    await page.setViewport({ width, height });
    await shoot(page, name);
    assert.deepEqual(await measure(page, measures), {}, `${name} at ${width}x${height}`);
  }
}

// ── The check of itself ────────────────────────────────────────────────────

/** One small page of kit parts that is right, and the same page with one fault each: the right measure must find it. */
async function checkItself() {
  const harness = await openHarness({
    frame: true,
    view: `
import { GoButton, KitIcon, Lettering } from "./src/components/create/kit";
const Page = ({ session, file, phone, props: { fault, late } }) => (
  <div data-clip-page="self" data-phone={phone} className={"ve-no-padding pk " + clipFace.variable + " " + clipFonts} style={{ flex: "1 1 0", overflow: "auto", background: "var(--pk-paper)", padding: 20 }}>
    <h1 className="pk-tt red" aria-label={session.name} style={{ fontSize: 30 }}><Lettering rows={[session.name]} /></h1>
    <GoButton onClick={file.press} style={fault === "low" ? { marginTop: 900 } : undefined}>ดาวน์โหลดคลิป</GoButton>
    {fault === "two" && <GoButton>ทำคลิปถัดไป</GoButton>}
    <p style={{ position: "relative" }}>
      <button type="button" className="pk-b2" onClick={() => session.player.setTimeMs((ms) => ms + 500)}><KitIcon name="play" />{session.player.timeMs} ms</button>
      {fault === "covered" && <i style={{ position: "absolute", inset: 0 }} />}
    </p>
    <video ref={session.player.videoRef} src={session.player.previewVideoUrl} muted autoPlay loop playsInline style={{ width: 90 }} />
    <input aria-label="name" value={session.name} onChange={(event) => session.setName(event.target.value)} style={{ display: "block", height: 48, fontSize: fault === "smallfield" ? 14 : 16, background: "#fff", outline: fault === "noring" ? "none" : undefined, boxShadow: fault === "noring" ? "none" : undefined }} />
    {fault === "slips" && <button type="button" className="pk-b2" onFocus={(event) => event.currentTarget.blur()}>แก้</button>}
    <input aria-label="search" placeholder="ค้นหาภาพ" className={fault === "palefield" ? "placeholder:text-[#a89a88]" : "placeholder:text-[#5a5047]"} style={{ display: "block", height: 48, fontSize: 16, background: "#fff" }} />
    {/* Cream words on a plate that is drawn behind them, as everywhere in the kit. */}
    <p style={{ position: "relative", isolation: "isolate", width: "max-content", padding: 4, color: "var(--pk-paper)" }}>
      <svg style={{ position: "absolute", inset: 0, width: fault === "plate" ? "50%" : "100%", height: "100%", zIndex: -1 }}><rect width="100%" height="100%" fill="#0b0b0b" /></svg>กำลังเตรียมไฟล์</p>
    <ol>{session.rows.map((row) => <li key={row.index} style={{ minHeight: 60 }}>{row.text}</li>)}</ol>
    {fault === "wide" && <p style={{ width: 1600, height: 20 }} />}
    {fault === "outside" && <p style={{ overflow: "hidden" }}><span style={{ display: "block", marginLeft: "calc(100vw - 60px)", whiteSpace: "nowrap" }}>บันทึกแล้ว</span></p>}
    {fault === "small" && <button type="button" style={{ height: 30, minWidth: 60 }}>แก้</button>}
    {fault === "tiny" && <p style={{ fontSize: 14 }}>บันทึกแล้ว</p>}
    {fault === "broken" && <p style={{ width: 40, wordBreak: "break-all" }}>ดาวน์โหลด</p>}
    {fault === "pale" && <p style={{ color: "#938b81" }}>บันทึกแล้ว</p>}
    {fault === "faint" && <div style={{ opacity: .5 }}><p>บันทึกแล้ว</p></div>}
    {fault === "red" && <p style={{ color: "var(--pk-red)" }}>บันทึกแล้ว</p>}
    {fault === "unseen" && <p style={{ position: "relative" }}>บันทึกแล้ว<i style={{ position: "absolute", inset: 0, background: "#fff" }} /></p>}
    {fault === "notab" && <button type="button" tabIndex={-1} style={{ minWidth: 60, minHeight: 44 }}>แก้</button>}
    {fault === "asks" && <img src="/create/none.jpg" alt="" />}
    {late && <p id="late">{late}</p>}
  </div>
);
const View = Page;`,
  });

  const faults: Record<string, [measure: string, says: RegExp]> = {
    low: ["first", /not on the first screen/], two: ["first", /2 main buttons/],
    wide: ["sideways", /scrolls sideways/], outside: ["sideways", /"บันทึกแล้ว" leaves the window/],
    small: ["targets", /"แก้" is 60 x 30/], covered: ["targets", /ms" is covered by <i/],
    tiny: ["lettering", /"บันทึกแล้ว" is 14px/], smallfield: ["lettering", /the field "name" is 14px/], broken: ["lettering", /"ดาวน์โหลด" is broken/],
    pale: ["contrast", /"บันทึกแล้ว" has a contrast of 3\.\d/], faint: ["contrast", /"บันทึกแล้ว" has a contrast of [23]\./], red: ["contrast", /"บันทึกแล้ว" has a contrast of 3\./],
    palefield: ["contrast", /"ค้นหาภาพ" has a contrast of 2\./], plate: ["contrast", /"กำลังเตรียมไฟล์" has a contrast of 1\.00/], unseen: ["contrast", /"บันทึกแล้ว" is there but cannot be seen/],
    noring: ["focus", /"name" does not show that it has the focus/], notab: ["focus", /"แก้" is never reached with Tab/],
  };
  for (const frame of [true, false]) harness.check(`a page that is right: nothing is found in any size, ${frame ? "in the frame" : "alone"}`, async () => {
    const { page, close } = await harness.open("ready", { frame });
    assert.equal(await page.$$eval(".pk-top", (bars) => bars.length), frame ? 1 : 0);
    await everySize(page, frame ? "self" : "self-alone", { main: true });
    assert.match((await firstScreen(page, false)).join(), /1 main buttons: "ดาวน์โหลดคลิป", there must be none/);
    await close();
  });
  for (const names of [Object.keys(faults).slice(0, 9), Object.keys(faults).slice(9)]) {
    harness.check(`each fault is found by its own measure and by no other: ${names.join(", ")}`, async () => {
      const { page, change, close } = await harness.open("ready", { size: CLIP_SIZES[2] });
      for (const name of names) {
        await change({ props: { fault: name } });
        const [where, says] = faults[name];
        const found = await measure(page, { main: true });
        assert.deepEqual(Object.keys(found), [where], `${name}: ${JSON.stringify(found)}`);
        assert.equal(found[where].length, 1, `${name}: ${found[where].join("; ")}`);
        assert.match(found[where][0], says);
      }
      await close();
    });
  }
  harness.check("the sample lives: what is pressed and typed is on the page and noted, the film can be wound, the order of the focus is told", async () => {
    const { page, calls, change, now, requests, close } = await harness.open("ready", { file: { state: "making", percent: 40 }, answer: ({ path }) => path === "/api/mine" ? { body: { is: "mine" } } : null });
    await page.evaluate(() => { document.querySelector<HTMLElement>(".pk-b2")!.click(); document.querySelector<HTMLElement>(".pk-b2")!.click(); document.querySelector<HTMLElement>(".pk-go")!.click(); });
    await page.focus("[aria-label=name]");
    await page.keyboard.press("End");
    await page.keyboard.type("!");
    const { session, file } = await now();
    assert.deepEqual([session.player.timeMs, file.state, file.percent, session.name.endsWith("!")], [1_000, "making", 40, true]);
    assert.deepEqual([await calls("file.press"), (await calls("setName")).length], [[["file.press", "event"]], 1]);
    assert.equal(await page.$eval(".pk-b2", (button) => button.textContent), "1000 ms");
    await change({ session: { rows: [] }, props: { late: "later" } });
    assert.deepEqual(await page.evaluate(() => [document.querySelectorAll("li").length, document.querySelector("#late")?.textContent]), [0, "later"]);
    await wind(page, 1_500);
    assert.deepEqual(await page.$eval("video", (video) => [video.currentTime, video.paused]), [1.5, true]);
    assert.deepEqual((await focusOrder(page)).order, ["ดาวน์โหลดคลิป", "1000 ms", "name", "search"]);
    // One stop leaves the focus on the page itself: the walk goes on behind it.
    await change({ props: { fault: "slips" } });
    assert.deepEqual(await focusOrder(page), { order: ["ดาวน์โหลดคลิป", "1000 ms", "name", "search"], problems: [`"แก้" is never reached with Tab`] });
    await change({ props: { fault: "" } });
    assert.deepEqual(await page.evaluate(() => fetch("/api/mine").then((answer) => answer.json())), { is: "mine" });
    assert.ok(requests.some((request) => request.path === "/api/mine" && request.method === "GET"));
    await page.setViewport({ width: 390, height: 844 });
    await page.waitForSelector("[data-clip-page][data-phone=true]");
    await close();
  });
  harness.check("a picture that is not there fails the check", async () => {
    const { close } = await harness.open("ready", { props: { fault: "asks" } });
    await assert.rejects(close, /none\.jpg/);
  });
  await harness.finish();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await checkItself();
