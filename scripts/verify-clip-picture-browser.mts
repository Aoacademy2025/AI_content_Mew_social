/**
 * "เปลี่ยนภาพ" of the edit page in a real browser: finding, choosing, the person's own file, and the AI picture that
 * spends credits. The server is a fake one that counts payments by the key the real one uses: whatever happens to the
 * answer, one "สร้างเลย" is paid once. Usage: npx tsx scripts/verify-clip-picture-browser.mts
 */
import assert from "node:assert/strict";
import { closeSync, ftruncateSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "puppeteer";
import type { PictureChoice } from "../src/app/(dashboard)/video-editor/_v2/clip-session-types";
import { type Answer, type Answerer, CLIP_SIZES, everySize, land, openHarness, type OpenOptions, shoot } from "./clip-browser-harness.mts";
import type { ClipSampleName } from "./fixtures/clip-session";

declare global {
  interface Window { __picks: PictureChoice[]; __left: unknown[]; /** So often the clip said "not now". */ __refused: number }
}

const [COMPUTER, , PHONE] = CLIP_SIZES;
const ROUTE = "/api/videos/broll-window/";
const WORDS = {
  first: "ภาพเดิม", gone: "ภาพเดิมหมดเวลาเก็บแล้ว", other: "หาภาพอื่น", file: "ใช้ไฟล์ของฉัน", ai: "สร้างภาพ AI ใหม่", go: "สร้างเลย", no: "ไม่ใช้",
  plans: "ดูแพ็กเกจ", filePlan: "ใช้ไฟล์ของตัวเองได้ในแผน Pro", big: "รูปไม่เกิน 20 MB วิดีโอไม่เกิน 200 MB",
  nothing: "ไม่เจอภาพที่ตรง ลองคำอื่น", often: "ค้นถี่ไปนิด รอสักครู่แล้วลองใหม่", hour: "เปลี่ยนภาพครบจำนวนของชั่วโมงนี้แล้ว รอสักครู่แล้วลองใหม่",
  lost: "เชื่อมต่อไม่สำเร็จ", again: "ลองอีกครั้ง", waits: "ภาพที่สั่งไว้รออยู่", put: "ใส่ภาพนี้", making: "กำลังสร้าง", sending: "กำลังอัปโหลด",
  used: "ใช้สิทธิ์ทดลอง Hero AI Image ครบ 8 ภาพแล้ว อัปเกรดเพื่อสร้างต่อหรือเปลี่ยนไปใช้ Stock ฟรี",
};

// ── The page round it ──────────────────────────────────────────────────────

/** The third row, open, and the place under it, in the sizes of the edit page. A chosen picture is put into the row. */
const VIEW = `
import { useEffect, useState } from "react";
import { clipOf, settleAiOrders } from "./src/lib/ai-picture-orders";
import { PicturePicker } from "./src/components/clip/picture-picker";
import { useGivePictures } from "./src/components/clip/use-row-picture";
const CSS = \`
.st { --ed-u: min(100vw / 1440, max(100vh - 64px, 544px) / 836); --pk-u: var(--ed-u); --r: calc(10 * var(--ed-u)); box-sizing: border-box; min-height: 100vh; padding: calc(12 * var(--r)) 0 0 calc(38.1 * var(--r)); background: var(--pk-paper); font-weight: 500; font-size: max(16px, 1.6 * var(--r)); line-height: 1.45; }
.st-col { width: calc(100vw - 62.9 * var(--r)); overflow: hidden auto; }
.st-line { display: flex; align-items: center; gap: calc(2 * var(--r)); min-height: calc(14.8 * var(--r)); padding: 0 calc(2.4 * var(--r)) 0 calc(4 * var(--r)); border: 3px solid var(--pk-ink); border-right: 0; border-radius: 6px 0 0 7px; }
.st-pic { flex: none; width: calc(5.6 * var(--r)); height: calc(9.96 * var(--r)); background: var(--pk-ink); }
.st-pic > * { display: block; width: 100%; height: 100%; object-fit: cover; }
.st-line p { margin: 0; font-size: calc(3 * var(--r)); font-weight: 600; }
.st-line button { min-height: 44px; font-weight: 600; }
.st-alt { min-width: 0; margin: calc(-.7 * var(--r)) 0 0 calc(1.7 * var(--r)); padding: calc(1.2 * var(--r)) calc(4 * var(--r)) calc(1.8 * var(--r)) calc(2.3 * var(--r)); background: linear-gradient(var(--pk-paper), var(--pk-paper)) calc(.4 * var(--r)) 0 / 100% calc(100% - .7 * var(--r)) no-repeat var(--pk-ink); border-radius: 0 0 0 calc(.7 * var(--r)); }
@media (max-width: 760px) {
  .st { --ed-u: 1px; padding: 180px 0 80px; }
  .st-col { width: auto; }
  .st-line { min-height: 112px; padding: 9px 14px 10px 32px; gap: 12px; border-width: 3px 0; border-radius: 0; }
  .st-pic { width: 42px; height: 75px; }
  .st-line p { font-size: 20px; }
  .st-alt { margin: 0; padding: 4px 14px 20px 32px; background: none; }
}\`;
window.__picks ??= [];
window.__left ??= [];
window.__refused ??= 0;
const put = (item, choice) => choice.kind === "original"
  ? { ...item, picture: item.first.picture ?? item.picture, edit: null, first: { state: "shown" } }
  : { ...item, picture: { src: choice.src, still: choice.src.endsWith(".jpg") }, edit: choice, first: item.first.state === "shown" ? { state: "there", picture: item.picture } : item.first };
/** It holds what was chosen, as the clip does: also while the picker is closed. \`busy\`: it can take no picture now. */
const Page = ({ session, props }) => {
  const at = props.at ?? 2;
  const [open, setOpen] = useState(props.open ?? true);
  const [chosen, setChosen] = useState({});
  const [right, setRight] = useState(session.rights.aiPicture);
  const accountId = props.nobody ? null : session.accountId;
  useGivePictures({
    accountId, projectId: session.projectId, baseJobId: session.baseJobId, windows: session.windows,
    setPicture: (index, choice) => {
      if (props.busy) { window.__refused += 1; return false; }
      window.__picks.push(choice);
      setChosen((before) => ({ ...before, [index]: [...before[index] ?? [], choice] }));
      return true;
    },
    setAiPictureLeft: (left) => { window.__left.push(left); setRight((before) => before && { ...before, ...left }); },
  });
  // The server has taken what was chosen, unless it refuses it.
  useEffect(() => {
    if (props.refuses) return;
    const all = Object.values(chosen).flat();
    settleAiOrders(clipOf(accountId, session.projectId), ({ src }) => all.some((one) => one.src === src));
  });
  const row = { ...session.rows[at], ...props.row };
  const span = (chosen[at] ?? []).reduce(put, session.windows[at]);
  return (
    <div data-clip-page="edit" className="st" onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) window.__escaped = true; }}>
      <style>{CSS}</style>
      <div className="st-col">
        <div className="st-line">
          <span className="st-pic">{span.picture.still ? <img src={span.picture.src} alt="" /> : <video src={span.picture.src} muted playsInline />}</span>
          <div><p>{row.text}</p><button type="button" data-swap="" aria-expanded={open} onClick={() => setOpen(!open)}>เปลี่ยนภาพ</button></div>
        </div>
        {open && <div className="st-alt"><PicturePicker
          key={span.index} accountId={accountId} projectId={session.projectId}
          row={row} window={span} search={session.pictureSearch} rights={{ ...session.rights, aiPicture: right }}
          onClose={() => { setOpen(false); document.querySelector("[data-swap]").focus(); }}
        /></div>}
      </div>
    </div>
  );
};
const View = (all) => all.props.away ? <p>another page</p> : <Page {...all} />;`;

// ── The studio's server ────────────────────────────────────────────────────

const TILES = ["ayutthaya", "coffee-comic", "chaophraya", "tips", "unboxing", "news", "compare", "first-100k", "rainy-chat", "doodle"];
const film = (tile: string) => `/create/${tile}/small.mp4`;
const found = (tiles = TILES, from = 0) => ({
  body: { candidates: tiles.map((tile, place) => ({ id: `pexels:${from + place}`, provider: "pexels", thumb: `/create/${tile}/small.jpg`, videoUrl: film(tile), duration: 7, title: `stock ${tile}` })) },
});
const says = (status: number, error: string, message?: string, more = {}): Answer => ({ status, body: { error, message, ...more } });

/**
 * Answers one after the other. The browser itself sends a request again when its connection was cut, sometimes twice:
 * a cut stays until the check goes on.
 */
const inTurn = (list: Answer[]) => Object.assign(() => (list[0] === "cut" ? "cut" : list.shift() ?? null) as Answer, { on: () => void list.shift() });

/** What becomes of one AI order. `cut`, `never`, `page`: it was made and paid, and the answer is lost on its way. */
type Turn = "ok" | "cut" | "never" | "page" | "lost before" | Answer | Promise<"ok">;
type Given = { requestId: string; videoJobId: string; sceneIndex: number; durationSec: number };

function studio({ search = found(), select, upload, turns = [], trial = null }: {
  search?: Answer | Answerer; select?: Answer | Answerer; upload?: Answer | Answerer; turns?: Turn[]; trial?: number | null;
} = {}) {
  /** Every picture that was paid, by the idempotency key of `broll-window/generate`. */
  const paid = new Map<string, Record<string, unknown>>();
  const orders: Given[] = [];
  let balance = 40;
  const make = (given: Given) => {
    const key = `broll-window:${given.videoJobId}:scene:${given.sceneIndex}:request:${given.requestId}`;
    const before = paid.get(key);
    if (before) return { ...before, creditsSpent: 0, replayed: true };
    if (trial === null) balance -= 2;
    const made = {
      src: film(TILES[(paid.size + 5) % TILES.length]), clipDuration: 5, imageJobId: `image-${paid.size + 1}`, imageOutputUrl: "", creditsSpent: 2, quotedCreditCost: 2,
      fundingSource: "x", allowanceUsed: 1, allowanceRemaining: trial === null ? null : trial - 1, allowanceLimit: 8, balanceAfter: balance, replayed: false,
    };
    paid.set(key, made);
    return made;
  };
  const answer: Answerer = async (request) => {
    const reply = async (what: Answer | Answerer | undefined, usual: Answer) => (typeof what === "function" ? await what(request) : what) ?? usual;
    if (request.method !== "POST" || !request.path.startsWith(ROUTE)) return null;
    const body = request.body as Record<string, string>;
    switch (request.path.slice(ROUTE.length)) {
      case "search": return reply(search, null);
      case "select": return reply(select, { body: { src: body.videoUrl, clipDuration: 6.9 } });
      case "upload": return reply(upload, { body: { src: "/create/tips/small.jpg", clipDuration: 5, stillImage: true } });
      case "generate": {
        const given = request.body as Given;
        orders.push(given);
        const [next = "ok"] = turns;
        if (next !== "cut" && next !== "lost before") turns.shift();
        const turn = await next;
        if (turn === "lost before") return "cut";
        if (typeof turn === "object") return turn;
        const made = make(given);
        if (turn === "cut" || turn === "never") return turn;
        // A server in between answers with a page of its own.
        return turn === "page" ? { status: 502, body: "Bad gateway" } : { body: made };
      }
      default: return null;
    }
  };
  return { answer, orders, payments: () => paid.size, /** The net is back. */ on: () => void turns.shift() };
}

// ── What a person does and sees ────────────────────────────────────────────

const harness = await openHarness({ view: VIEW });
const files = mkdtempSync(path.join(tmpdir(), "clip-picture-"));
process.on("exit", () => rmSync(files, { recursive: true, force: true }));
/** A file of this size. The big ones are empty and are never read. */
const fileOf = (name: string, bytes: number) => {
  const file = path.join(files, name);
  if (bytes < 1_000) writeFileSync(file, Buffer.alloc(bytes, 1));
  else { const handle = openSync(file, "w"); ftruncateSync(handle, bytes); closeSync(handle); }
  return file;
};
const FILES = {
  photo: fileOf("photo.png", 400), film: fileOf("film.MOV", 400), sheet: fileOf("sheet.pdf", 400),
  bigPhoto: fileOf("big.jpg", 20 * 1024 * 1024 + 1), bigFilm: fileOf("big.mp4", 200 * 1024 * 1024 + 1),
};

async function open(sample: ClipSampleName, server = studio(), options: OpenOptions = {}) {
  const clip = await harness.open(sample, { answer: server.answer, ...options });
  const { page, requests } = clip;
  const asked = (what: string) => requests.filter((request) => request.path === ROUTE + what);
  const press = async (name: string) => {
    const node = await page.evaluateHandle((wanted) => {
      const at = document.querySelector("dialog:modal") ?? document;
      return [...at.querySelectorAll<HTMLElement>("button, a")].find((one) => [one.getAttribute("aria-label"), one.innerText.trim()].includes(wanted));
    }, name);
    assert.ok(node.asElement(), `there is a "${name}" to press`);
    await (node.asElement() as Awaited<ReturnType<Page["$"]>>)!.click();
  };
  const says = (words: string) => page.waitForFunction((wanted) => document.querySelector<HTMLElement>("[data-clip-page]")?.innerText.includes(wanted), {}, words);
  const silent = (words: string) => page.waitForFunction((wanted) => !document.querySelector<HTMLElement>("[data-clip-page]")?.innerText.includes(wanted), {}, words);
  return {
    ...clip, asked, press, says, silent,
    picks: () => page.evaluate(() => window.__picks),
    picked: async (count: number) => { await page.waitForFunction((many) => window.__picks.length >= many, {}, count); return page.evaluate(() => window.__picks); },
    left: () => page.evaluate(() => window.__left),
    pictures: () => page.waitForSelector(".pic-tile img"),
    /** The names of the tiles; the chosen one with a mark. */
    tiles: () => page.$$eval(".pic [role=radio]", (all) => all.map((one) => (one.getAttribute("aria-checked") === "true" ? "✓ " : "") + one.getAttribute("aria-label"))),
    question: () => page.$eval("dialog:modal", (node) => [node.querySelector("h2")!.getAttribute("aria-label") ?? node.querySelector("h2")!.textContent, ...[...node.querySelectorAll<HTMLElement>("li, button")].map((one) => one.innerText.trim())]),
    asks: () => page.waitForSelector("dialog:modal"),
    noQuestion: async () => { assert.equal(await page.$("dialog"), null, "no question is on the page"); },
    order: () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith("clip-ai-picture:")).map(([key, value]) => [key, JSON.parse(value)] as const)),
    focused: () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? (document.activeElement as HTMLElement).innerText.trim()),
    reload: async () => { await page.reload({ waitUntil: "load" }); await page.waitForSelector(".pic"); await land(page); },
    give: async (file: string) => {
      const [chooser] = await Promise.all([page.waitForFileChooser(), press(WORDS.file)]);
      await chooser.accept([file]);
    },
    /** The question answered with yes. */
    order1: async () => { await press(WORDS.ai); await page.waitForSelector("dialog:modal"); await press(WORDS.go); },
  };
}
const failing = { netErrors: true };
const strip = { main: false, mayScroll: ".pic-strip" };

// ── How it looks: every state in four sizes ────────────────────────────────

harness.check("looks: pictures were found, the clip's own one is marked", async () => {
  const { page, pictures, tiles, close } = await open("ready");
  await pictures();
  assert.deepEqual((await tiles()).slice(0, 2), [`✓ ${WORDS.first}`, "stock ayutthaya"]);
  assert.equal(await page.$eval(".pic input[placeholder]", (field) => (field as HTMLInputElement).placeholder), WORDS.other);
  // On a phone the next one peeks in: the strip can be pushed.
  await page.setViewport({ width: PHONE[0], height: PHONE[1] });
  await land(page);
  const [end, tile] = await page.evaluate(() => [document.querySelector(".pic-strip")!.getBoundingClientRect().right, document.querySelectorAll(".pic-tile")[5].getBoundingClientRect().left]);
  assert.ok(end - tile > 8, `${end - tile}px of the sixth picture are seen`);
  await everySize(page, "pictures", strip);
  await close();
});
harness.check("looks: another picture is in the row, the first one can be had back", async () => {
  const { page, pictures, says, close } = await open("pictureWaits");
  await pictures();
  await says(WORDS.first);
  await everySize(page, "original", strip);
  await close();
});
harness.check("looks: the first picture is not kept any more", async () => {
  const { page, pictures, says, tiles, close } = await open("firstPictureGone");
  await pictures();
  await says(WORDS.gone);
  assert.ok(!(await tiles()).some((name) => name.includes(WORDS.first)));
  await everySize(page, "original-gone", strip);
  await close();
});
harness.check("looks: while pictures are looked for", async () => {
  const { page, close } = await open("ready", studio({ search: "never" }));
  await page.waitForSelector(".pic-strip[aria-busy=true] .pic-wait");
  await everySize(page, "looking", strip);
  await close();
});
harness.check("looks: nothing was found", async () => {
  const { page, says, close } = await open("ready", studio({ search: found([]) }));
  await says(WORDS.nothing);
  await everySize(page, "nothing", strip);
  await close();
});
harness.check("looks: the search has no answer, and nothing else is in the strip", async () => {
  const { page, says, close } = await open("firstPictureGone", studio({ search: "cut" }), failing);
  await says(WORDS.lost);
  await says(WORDS.again);
  await everySize(page, "search-lost", strip);
  await close();
});
harness.check("looks: a chosen picture is on its way", async () => {
  const { page, pictures, press, close } = await open("ready", studio({ select: "never" }));
  await pictures();
  await press("stock coffee-comic");
  await page.waitForSelector(".pic-tile[aria-busy] .pic-dot");
  await everySize(page, "choosing", strip);
  await close();
});
harness.check("looks: a file is on its way", async () => {
  const { page, pictures, give, says, close } = await open("ready", studio({ upload: "never" }));
  await pictures();
  await give(FILES.photo);
  await says(WORDS.sending);
  await everySize(page, "uploading", strip);
  await close();
});
harness.check("looks: an AI picture is being made", async () => {
  const { page, pictures, order1, says, close } = await open("ready", studio({ turns: ["never"] }));
  await pictures();
  await order1();
  await says(WORDS.making);
  await everySize(page, "making", strip);
  await close();
});
harness.check("looks: an own file is not in the plan", async () => {
  const { page, pictures, press, says, asked, close } = await open("free");
  await pictures();
  await press(WORDS.file);
  await says(WORDS.filePlan);
  assert.equal(await page.$eval(".pic-say a", (link) => `${link.textContent} ${link.getAttribute("href")}`), `${WORDS.plans} /pricing`);
  await everySize(page, "file-plan", strip);
  assert.equal(asked("upload").length, 0);
  await close();
});
harness.check("looks: the answer about an AI picture was lost", async () => {
  const { page, pictures, order1, says, close } = await open("ready", studio({ turns: ["cut"] }), failing);
  await pictures();
  await order1();
  await says(WORDS.lost);
  await everySize(page, "making-lost", strip);
  await close();
});
for (const [name, sample, words] of [
  ["question", "ready", ["สร้างภาพใหม่ใช้ 2 เครดิต", "ทำเสร็จแล้วจะเหลือ 38 เครดิต", WORDS.go, WORDS.no]],
  ["question-trial", "trial", ["ใช้ภาพ AI 1 ภาพ จากที่เหลือ 5 ภาพ", WORDS.go, WORDS.no]],
  ["question-credits", "noCredits", ["เครดิตไม่พอ", "ต้องใช้ 2 เหลือ 1", WORDS.plans, "กลับไปแก้"]],
] as const) {
  harness.check(`looks: ${name}`, async () => {
    const { page, pictures, press, question, asks, asked, close } = await open(sample);
    await pictures();
    await press(WORDS.ai);
    await asks();
    assert.deepEqual(await question(), words);
    await everySize(page, name, { main: true });
    assert.equal(asked("generate").length, 0, "nothing is asked of the server before the answer");
    await close();
  });
}
harness.check("looks: a trial without pictures left gets the server's own sentence, before it is asked", async () => {
  assert.ok(readFileSync("src/lib/video-hero-image.server.ts", "utf8").includes(WORDS.used), "the server still says it with these words");
  const { page, pictures, press, question, asks, asked, close } = await open("ready", studio(), { session: { rights: { pictures: true, logo: true, ownFile: true, music: true, aiPicture: { price: 2, balance: 9, allowanceLeft: 0 } } } });
  await pictures();
  await press(WORDS.ai);
  await asks();
  assert.deepEqual(await question(), [WORDS.used, WORDS.plans, "กลับไปแก้"]);
  await everySize(page, "question-trial-used", { main: true });
  assert.equal(asked("generate").length, 0);
  await press(WORDS.plans);
  await page.waitForFunction(() => location.pathname === "/pricing");
  await close();
});

// ── Finding and choosing ───────────────────────────────────────────────────

harness.check("the search starts with the opening and not before, with the words of the row", async () => {
  const { page, asked, press, pictures, now, close } = await open("ready", studio(), { props: { open: false } });
  assert.equal(asked("search").length, 0);
  const { keyword } = (await now()).session.rows[2];
  assert.ok(keyword);
  await press("เปลี่ยนภาพ");
  await pictures();
  assert.deepEqual(asked("search").map(({ body }) => body), [{ keyword, brollRegionPreference: "auto" }]);
  // Closed and opened again.
  await press("เปลี่ยนภาพ");
  await page.waitForFunction(() => !document.querySelector(".pic"));
  await close();
});
harness.check("without a search word the words of the row are used, and the clip's mood and region go along", async () => {
  const { asked, pictures, close } = await open("ready", studio(), {
    session: { pictureSearch: { brollRegionPreference: "asian", stockMood: "warm" } as never }, props: { row: { keyword: null, text: ` ${"คำ ".repeat(150)}` } },
  });
  await pictures();
  const [{ body }] = asked("search") as { body: Record<string, string> }[];
  assert.deepEqual([body.brollRegionPreference, body.stockMood, body.keyword.length <= 200, body.keyword.startsWith("คำ คำ")], ["asian", "warm", true, true]);
  await close();
});
harness.check("a row without any words asks nothing until something is typed", async () => {
  const { page, asked, pictures, tiles, close } = await open("ready", studio(), { props: { row: { keyword: null, text: "" } } });
  assert.deepEqual([asked("search").length, await tiles()], [0, [`✓ ${WORDS.first}`]]);
  await page.type(".pic input[placeholder]", "  ทะเล   ตอนเช้า ");
  await page.keyboard.press("Enter");
  await pictures();
  assert.deepEqual(asked("search").map(({ body }) => (body as { keyword: string }).keyword), ["ทะเล ตอนเช้า"]);
  await close();
});
harness.check("the newest search wins, also when an older one is answered later", async () => {
  let letGo = () => {};
  let letGoNew = () => {};
  const held = new Promise<void>((resolve) => { letGo = resolve; });
  const heldNew = new Promise<void>((resolve) => { letGoNew = resolve; });
  const server = studio({ search: async ({ body }) => (body as { keyword: string }).keyword === "ทะเล" ? heldNew.then(() => found(["news"], 50)) : held.then(() => found(["tips"], 90)) });
  const { page, tiles, pictures, asked, close } = await open("ready", server);
  await page.type(".pic input[placeholder]", "ทะเล");
  await page.keyboard.press("Enter");
  await land(page);
  // The one that was given up is no failure.
  assert.deepEqual(await page.evaluate(() => [document.querySelector(".pic-strip")!.getAttribute("aria-busy"), document.querySelector(".pic-top [role=status]")!.textContent]), ["true", ""]);
  letGoNew();
  await pictures();
  letGo();
  await land(page);
  await land(page);
  assert.deepEqual([await tiles(), asked("search").length], [[`✓ ${WORDS.first}`, "stock news"], 2]);
  await close();
});
harness.check("the limits of the search, in the plan's words or the server's own", async () => {
  const monthly = "คลังภาพของเดือนนี้ใช้ครบแล้ว";
  const answers: Answer[] = [says(429, "managed_stock_rate_limited", "x"), says(429, "managed_stock_budget_exceeded", monthly), found()];
  const { press, says: sees, silent, pictures, asked, focused, page, close } = await open("ready", studio({ search: () => answers.shift()! }), failing);
  await sees(WORDS.often);
  await press(WORDS.again);
  await sees(monthly);
  assert.ok(await page.evaluate(() => document.querySelector(".pic")!.contains(document.activeElement)), `the focus stays in the picker, it is on "${await focused()}"`);
  await press(WORDS.again);
  await pictures();
  await silent(monthly);
  assert.equal(new Set(asked("search").map(({ body }) => JSON.stringify(body))).size, 1);
  await close();
});
harness.check("a press puts the picture into the row at once, and the same one is not fetched twice", async () => {
  const { page, press, picked, pictures, asked, tiles, now, close } = await open("ready");
  await pictures();
  const { keyword } = (await now()).session.rows[2];
  await press("stock tips");
  const stock = { kind: "stock", src: film("tips"), keyword, clipDuration: 6.9 };
  assert.deepEqual(await picked(1), [stock]);
  assert.deepEqual(asked("select").map(({ body }) => body), [{ videoUrl: film("tips"), provider: "pexels", keyword }]);
  assert.deepEqual((await tiles()).filter((name) => name.startsWith("✓")), ["✓ stock tips"]);
  await press("stock tips");
  await press("stock news");
  await picked(2);
  await press("stock tips");
  assert.deepEqual((await picked(3))[2], stock);
  // Closed and opened again: it is still marked.
  await press("เปลี่ยนภาพ");
  await page.waitForFunction(() => !document.querySelector(".pic"));
  await press("เปลี่ยนภาพ");
  await page.waitForSelector("[aria-label='stock tips'][aria-checked=true]");
  await press(WORDS.first);
  assert.deepEqual((await picked(4))[3], { kind: "original" });
  assert.deepEqual([asked("select").length, (await tiles())[0], (await picked(4)).length], [2, `✓ ${WORDS.first}`, 4]);
  await close();
});
harness.check("a double press fetches once, and the limit of the hour is told", async () => {
  const select = inTurn([says(429, "rate_limited", "x"), says(502, "download_failed", "ดาวน์โหลดคลิปไม่สำเร็จ"), "cut"]);
  const { page, press, says: sees, silent, pictures, picks, picked, asked, close } = await open("ready", studio({ select }), failing);
  await pictures();
  await page.$$eval("[role=radio]", (all) => { (all[2] as HTMLElement).click(); (all[2] as HTMLElement).click(); (all[3] as HTMLElement).click(); });
  await sees(WORDS.hour);
  assert.equal(asked("select").length, 1);
  await press("stock tips");
  await sees("ดาวน์โหลดคลิปไม่สำเร็จ");
  await press(WORDS.again);
  await sees(WORDS.lost);
  assert.deepEqual(await picks(), []);
  select.on();
  await press(WORDS.again);
  await picked(1);
  await silent(WORDS.lost);
  await close();
});
harness.check("the keys: arrows go through the pictures and choose nothing, Enter chooses, Esc closes", async () => {
  const { page, pictures, picks, picked, focused, asked, close } = await open("ready");
  await pictures();
  await page.focus("[role=radio]");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  assert.equal(await focused(), "stock coffee-comic");
  await page.keyboard.press("End");
  assert.equal(await focused(), "stock doodle");
  await page.keyboard.press("ArrowRight");
  assert.equal(await focused(), WORDS.first);
  await page.keyboard.press("ArrowLeft");
  assert.deepEqual([await focused(), await picks(), asked("select").length], ["stock doodle", [], 0]);
  assert.equal(await page.$$eval("[role=radio][tabindex='0']", (all) => all.length), 1);
  await page.keyboard.press("Enter");
  await picked(1);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".pic"));
  assert.equal(await page.evaluate(() => (window as { __escaped?: boolean }).__escaped), undefined, "the page does not close something else with it");
  await close();
});
harness.check("under the pointer a picture moves, for who wants movement", async () => {
  for (const moving of [true, false]) {
    const { page, pictures, close } = await open("ready", studio(), { moving });
    await pictures();
    assert.equal(await page.$$eval(".pic video", (all) => all.length), 0);
    await page.hover("[aria-label='stock ayutthaya']");
    if (moving) await page.waitForFunction(() => { const film = document.querySelector<HTMLVideoElement>("[aria-label='stock ayutthaya'] video"); return film && film.currentTime > 0; });
    await land(page);
    assert.equal(await page.$$eval(".pic video", (all) => all.length), moving ? 1 : 0);
    await close();
  }
});

// ── The person's own file ──────────────────────────────────────────────────

harness.check("an own photo and an own film", async () => {
  const answers: Answer[] = [{ body: { src: "/create/tips/small.jpg", clipDuration: 5, stillImage: true } }, { body: { src: film("news"), clipDuration: 8.2 } }];
  const { pictures, give, picked, asked, tiles, close } = await open("ready", studio({ upload: () => answers.shift()! }));
  await pictures();
  await give(FILES.photo);
  assert.deepEqual(await picked(1), [{ kind: "upload", src: "/create/tips/small.jpg", clipDuration: 5, stillImage: true }]);
  await give(FILES.film);
  assert.deepEqual((await picked(2))[1], { kind: "upload", src: film("news"), clipDuration: 8.2, stillImage: false });
  assert.match(String(asked("upload")[0].body), /name="file"; filename="photo\.png"/);
  assert.ok(!(await tiles()).some((name) => name.startsWith("✓")));
  await close();
});
harness.check("a file that is too big or of another kind is not sent", async () => {
  const { pictures, give, says: sees, asked, close } = await open("ready");
  await pictures();
  await give(FILES.sheet);
  await sees("รองรับเฉพาะรูป (jpg/png/webp) หรือวิดีโอ (mp4/mov/webm)");
  await give(FILES.bigPhoto);
  await sees(WORDS.big);
  await give(FILES.sheet);
  await sees("รองรับเฉพาะรูป");
  await give(FILES.bigFilm);
  await sees(WORDS.big);
  assert.equal(asked("upload").length, 0);
  await close();
});
harness.check("what the server says about a file", async () => {
  const busy = "กำลังประมวลผลไฟล์ก่อนหน้า";
  const upload = inTurn([says(403, "plan_required", "x"), says(413, "payload_too_large", "x"), says(429, "upload_busy", busy), "cut"]);
  const { pictures, give, press, says: sees, picked, close } = await open("ready", studio({ upload }), failing);
  await pictures();
  await give(FILES.photo);
  await sees(WORDS.filePlan);
  await sees(WORDS.plans);
  await give(FILES.photo);
  await sees(WORDS.big);
  await give(FILES.photo);
  await sees(busy);
  await press(WORDS.again);
  await sees(WORDS.lost);
  upload.on();
  await press(WORDS.again);
  await picked(1);
  await close();
});

harness.check("the clip can take no picture now: a chosen one, the first one and a file wait, and land once when it can", async () => {
  const { page, pictures, press, give, says: sees, silent, change, picks, picked, asked, tiles, now, close } = await open("ready");
  await pictures();
  const { keyword } = (await now()).session.rows[2];
  /** From now on. `refused`: it has come, and the clip did not take it. */
  const cannot = async () => { await change({ props: { busy: true } }); await page.evaluate(() => { window.__refused = 0; }); };
  const refused = () => page.waitForFunction(() => window.__refused > 0);
  const waits = async (label: string) => {
    await refused();
    await page.waitForSelector(`[aria-label='${label}'][aria-busy=true] .pic-dot`);
  };
  await cannot();
  await press("stock tips");
  await waits("stock tips");
  // One at a time, as for everything that is under way.
  await press("stock news");
  await land(page);
  assert.deepEqual([await picks(), asked("select").length, (await tiles()).filter((name) => name.startsWith("✓"))], [[], 1, [`✓ ${WORDS.first}`]]);
  await change({ props: {} });
  const stock = { kind: "stock", src: film("tips"), keyword, clipDuration: 6.9 };
  assert.deepEqual(await picked(1), [stock]);
  await page.waitForSelector("[aria-label='stock tips'][aria-checked=true]:not([aria-busy])");

  await cannot();
  await press(WORDS.first);
  await waits(WORDS.first);
  assert.equal((await picks()).length, 1);
  await change({ props: {} });
  assert.deepEqual((await picked(2))[1], { kind: "original" });

  // Fetched already: it is not asked for again.
  await cannot();
  await press("stock tips");
  await waits("stock tips");
  await change({ props: {} });
  assert.deepEqual([(await picked(3))[2], asked("select").length], [stock, 1]);

  await cannot();
  await give(FILES.photo);
  await sees(WORDS.sending);
  await refused();
  await sees(WORDS.sending);
  assert.equal((await picks()).length, 3);
  await change({ props: {} });
  assert.deepEqual((await picked(4))[3], { kind: "upload", src: "/create/tips/small.jpg", clipDuration: 5, stillImage: true });
  await silent(WORDS.sending);
  await land(page);
  assert.deepEqual([(await picks()).length, asked("upload").length], [4, 1]);
  await close();
});

// ── The AI picture: asked first, paid once ─────────────────────────────────

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** So many orders arrived, all with one id, and one was paid. `cut`: the browser may have sent it more often by itself. */
const paidOnce = (server: ReturnType<typeof studio>, orders: number, cut = false) => {
  assert.deepEqual([new Set(server.orders.map((one) => `${one.requestId} ${one.videoJobId}`)).size, server.payments()], [1, 1], "ids, payments");
  assert.ok(cut ? server.orders.length >= orders : server.orders.length === orders, `${server.orders.length} orders arrived, not ${orders}`);
};

harness.check("AI: nothing is asked before the yes; then one order, its picture and what is left", async () => {
  const server = studio();
  const { page, pictures, press, asks, focused, noQuestion, picked, left, order, order1, asked, question, now, close } = await open("ready", server);
  await pictures();
  await press(WORDS.ai);
  await asks();
  await press(WORDS.no);
  await noQuestion();
  assert.equal(await focused(), WORDS.ai);
  await press(WORDS.ai);
  await asks();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("dialog"));
  assert.ok(await page.$(".pic"), "Esc closes the question alone");
  assert.deepEqual([asked("generate").length, await order()], [0, []]);
  await order1();
  const { startMs, endMs, index } = (await now()).session.windows[2];
  const [given] = await picked(1);
  assert.deepEqual(given, { kind: "ai", src: film(TILES[5]), clipDuration: 5, imageJobId: "image-1" });
  assert.match(server.orders[0].requestId, ID);
  assert.deepEqual(server.orders, [{ requestId: server.orders[0].requestId, videoJobId: "sample-base-job", sceneIndex: index, durationSec: (endMs - startMs) / 1_000 }]);
  assert.deepEqual([await left(), await order(), server.payments()], [[{ balance: 38, allowanceLeft: null }], [], 1]);
  // Another one is another order, asked for again with what is left now.
  await press(WORDS.ai);
  await asks();
  assert.equal((await question())[1], "ทำเสร็จแล้วจะเหลือ 36 เครดิต");
  await press(WORDS.go);
  await picked(2);
  assert.deepEqual([new Set(server.orders.map((one) => one.requestId)).size, server.payments()], [2, 2]);
  await close();
});
harness.check("AI: a trial pays with its pictures", async () => {
  const { pictures, order1, picked, left, press, asks, question, close } = await open("trial", studio({ trial: 5 }));
  await pictures();
  await order1();
  await picked(1);
  assert.deepEqual(await left(), [{ balance: 40, allowanceLeft: 4 }]);
  await press(WORDS.ai);
  await asks();
  assert.equal((await question())[0], "ใช้ภาพ AI 1 ภาพ จากที่เหลือ 4 ภาพ");
  await close();
});
harness.check("AI: a double press is one order, written down before it is sent", async () => {
  const server = studio({ turns: ["never"] });
  const { page, pictures, press, asks, says: sees, order, noQuestion, close } = await open("ready", server);
  await pictures();
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = (...given) => { (window as { __kept?: string }).__kept ??= JSON.stringify(localStorage); return send(...given); };
  });
  await press(WORDS.ai);
  await asks();
  await page.$eval("dialog .pk-go", (button) => { (button as HTMLElement).click(); (button as HTMLElement).click(); });
  await sees(WORDS.making);
  await press(WORDS.making);
  await land(page);
  await noQuestion();
  paidOnce(server, 1);
  const [[key, kept]] = await order();
  assert.equal(key, `clip-ai-picture:sample-account:sample-clip:${kept.requestId}`);
  assert.deepEqual([kept.requestId, kept.videoJobId, kept.sceneIndex], [server.orders[0].requestId, "sample-base-job", server.orders[0].sceneIndex]);
  assert.ok((await page.evaluate(() => (window as { __kept?: string }).__kept))!.includes(kept.requestId), "the id is kept before the request goes out");
  await close();
});
harness.check("AI: an answer that is lost: the same order again, without a second question", async () => {
  const server = studio({ turns: ["lost before", "cut", "page", says(500, "internal", "x"), says(401, "Unauthorized"), says(503, "refund_pending", "กำลังคืนเครดิต", { retrySameRequest: true })] });
  const { pictures, order1, press, says: sees, picked, order, noQuestion, page, close } = await open("ready", server, failing);
  await pictures();
  await order1();
  for (let turn = 1; turn <= 6; turn += 1) {
    await page.waitForSelector(".pic-say button");
    if (turn <= 2) server.on();
    assert.equal((await order()).length, 1, `turn ${turn}: the order is kept`);
    if (turn === 6) await sees("กำลังคืนเครดิต");
    // Both ways to it.
    await press(turn % 2 ? WORDS.again : WORDS.ai);
    await noQuestion();
  }
  await picked(1);
  paidOnce(server, 7, true);
  assert.deepEqual(await order(), []);
  await close();
});
harness.check("AI: loaded again before the answer came: nothing is sent by itself, and the paid picture is there for no more credits", async () => {
  const server = studio({ turns: ["never"] });
  const { page, pictures, order1, says: sees, reload, press, picked, noQuestion, order, change, close } = await open("ready", server);
  await pictures();
  await order1();
  await sees(WORDS.making);
  await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.startsWith("clip-ai-picture:")));
  while (!server.orders.length) await land(page);
  await reload();
  // Its two credits were the last ones, and the clip has another file under it by now (what the real server makes of
  // that order: verify-clip-edit-flow.mts).
  await change({ session: { baseJobId: "newer-base-job" } });
  await sees(WORDS.waits);
  assert.equal(server.orders.length, 1);
  await shoot(page, "after-reload");
  await press(WORDS.put);
  await noQuestion();
  assert.equal((await picked(1))[0].kind, "ai");
  paidOnce(server, 2);
  assert.deepEqual([server.orders[1].videoJobId, await order()], ["sample-base-job", []]);
  await close();
});
harness.check("AI: the save refuses the picture: its order stays with the very same words, until a save takes it", async () => {
  const server = studio();
  const { pictures, order1, picked, order, change, page, close } = await open("ready", server, { props: { refuses: true } });
  await pictures();
  await order1();
  await picked(1);
  await land(page);
  const [[, kept]] = await order();
  assert.deepEqual([kept.requestId, kept.sceneIndex, kept.made.imageJobId], [server.orders[0].requestId, server.orders[0].sceneIndex, "image-1"]);
  await change({ props: {} });
  await land(page);
  assert.deepEqual([await order(), server.payments()], [[], 1]);
  await close();
});
harness.check("AI: an order this browser kept before orders had scenes still brings its picture", async () => {
  const server = studio();
  const { page, pictures, reload, press, says: sees, picked, order, close } = await open("ready", server);
  await pictures();
  await page.evaluate(() => localStorage.setItem("clip-ai-picture:sample-account:sample-clip:2", JSON.stringify({
    requestId: "11111111-1111-4111-8111-111111111111", videoJobId: "sample-base-job", at: Date.now() - 3_600_000,
  })));
  await reload();
  await sees(WORDS.waits);
  await press(WORDS.put);
  assert.equal((await picked(1))[0].kind, "ai");
  await land(page);
  assert.deepEqual([server.orders.map((one) => [one.requestId, one.videoJobId, one.sceneIndex]), await order()],
    [[["11111111-1111-4111-8111-111111111111", "sample-base-job", 2]], []]);
  await close();
});
harness.check("AI: an order of yesterday is over, and an order of another row, clip or person is not this one", async () => {
  const server = studio();
  const { page, pictures, reload, press, asks, silent, close } = await open("ready", server);
  await pictures();
  for (const [key, age] of [["sample-account:sample-clip:2", 25], ["sample-account:sample-clip:3", 1], ["sample-account:other-clip:2", 1], ["other:sample-clip:2", 1]] as const) {
    await page.evaluate((name, hours) => {
      localStorage.setItem(`clip-ai-picture:${name}`, JSON.stringify({ requestId: "11111111-1111-4111-8111-111111111111", videoJobId: "sample-base-job", at: Date.now() - hours * 3_600_000 }));
    }, key, age);
  }
  await reload();
  await pictures();
  await silent(WORDS.lost);
  await silent(WORDS.waits);
  await press(WORDS.ai);
  await asks();
  assert.equal(server.orders.length, 0);
  await close();
});
harness.check("AI: a plain no of the server ends the order: its own words, and the next one is asked for again", async () => {
  const back = "สร้าง Hero AI Image ไม่สำเร็จ ระบบคืนเครดิตแล้ว กรุณาลองใหม่อีกครั้ง";
  const server = studio({ turns: [says(503, "generation_failed", back), says(429, "RATE_LIMITED", "ขอถี่เกินไป"), says(404, "video_not_found", "ไม่พบวิดีโอต้นฉบับ")] });
  const { page, pictures, order1, says: sees, order, picked, close } = await open("ready", server, failing);
  await pictures();
  for (const words of [back, "ขอถี่เกินไป", "ไม่พบวิดีโอต้นฉบับ"]) {
    await order1();
    await sees(words);
    assert.deepEqual([await order(), await page.$(".pic-say button")], [[], null]);
  }
  await order1();
  await picked(1);
  assert.deepEqual([new Set(server.orders.map((one) => one.requestId)).size, server.payments()], [4, 1]);
  await close();
});
harness.check("AI: the server finds too little left: its numbers, its sentence", async () => {
  const server = studio({ turns: [says(402, "insufficient_credits", "x", { need: 3, balance: 1 }), says(402, "allowance_exhausted", WORDS.used, { remainingImages: 0 })] });
  const { page, pictures, order1, question, press, order, noQuestion, close } = await open("ready", server, failing);
  await pictures();
  await order1();
  await page.waitForFunction(() => document.querySelector("dialog li")?.textContent === "ต้องใช้ 3 เหลือ 1");
  assert.deepEqual(await question(), ["เครดิตไม่พอ", "ต้องใช้ 3 เหลือ 1", WORDS.plans, "กลับไปแก้"]);
  await press("กลับไปแก้");
  await noQuestion();
  await order1();
  await page.waitForFunction((words) => document.querySelector("dialog h2")?.textContent === words, {}, WORDS.used);
  assert.deepEqual([server.payments(), await order()], [0, []]);
  await close();
});
harness.check("AI: closed while it is made: it is still there when opened again, and lands in its row either way", async () => {
  for (const reopen of [true, false]) {
    let letGo = () => {};
    const server = studio({ turns: [new Promise<"ok">((resolve) => { letGo = () => resolve("ok"); })] });
    const { page, pictures, order1, press, says: sees, picked, order, close } = await open("ready", server);
    await pictures();
    await order1();
    await sees(WORDS.making);
    await press("เปลี่ยนภาพ");
    await page.waitForFunction(() => !document.querySelector(".pic"));
    if (reopen) {
      await press("เปลี่ยนภาพ");
      await sees(WORDS.making);
      await press(WORDS.making);
    }
    letGo();
    assert.equal((await picked(1)).length, 1);
    await land(page);
    assert.deepEqual([(await picked(1)).length, await order()], [1, []]);
    paidOnce(server, 1);
    await close();
  }
});
harness.check("AI: the page was left: the picture stays an open order and is there when somebody comes back", async () => {
  let letGo = () => {};
  const server = studio({ turns: [new Promise<"ok">((resolve) => { letGo = () => resolve("ok"); })] });
  const { page, pictures, order1, says: sees, change, picks, picked, press, order, noQuestion, close } = await open("ready", server);
  await pictures();
  await order1();
  await sees(WORDS.making);
  await change({ props: { away: true } });
  const answered = page.waitForResponse((answer) => answer.url().endsWith("/generate"));
  letGo();
  await answered;
  await land(page);
  assert.deepEqual([await picks(), (await order()).length], [[], 1]);
  await change({ props: {} });
  await sees(WORDS.waits);
  await press(WORDS.put);
  await noQuestion();
  await picked(1);
  paidOnce(server, 2);
  await close();
});
harness.check("AI: made while the clip can take no picture: its order is open until it is in the clip, and it lands once", async () => {
  for (const closed of [false, true]) {
    const server = studio();
    const { page, pictures, order1, press, says: sees, change, picks, picked, left, order, silent, close } = await open("ready", server, { props: { busy: true } });
    await pictures();
    await order1();
    // What is left is told at once: it was paid.
    await page.waitForFunction(() => window.__left.length === 1 && window.__refused > 0);
    await sees(WORDS.making);
    if (closed) {
      await press("เปลี่ยนภาพ");
      await page.waitForFunction(() => !document.querySelector(".pic"));
    } else {
      await press(WORDS.making);
      await press("stock tips");
    }
    await land(page);
    assert.deepEqual([await picks(), (await order()).length, server.orders.length], [[], 1, 1], "not in the clip, and not lost");
    await change({ props: { busy: false } });
    assert.deepEqual(await picked(1), [{ kind: "ai", src: film(TILES[5]), clipDuration: 5, imageJobId: "image-1" }]);
    await silent(WORDS.making);
    await change({ props: { busy: false } });
    await land(page);
    assert.deepEqual([(await picks()).length, await order(), (await left()).length], [1, [], 1]);
    paidOnce(server, 1);
    await close();
  }
});
harness.check("AI: loaded again while it waits for the clip: the order brings the same picture", async () => {
  const server = studio();
  const { page, pictures, order1, says: sees, reload, press, noQuestion, picked, order, close } = await open("ready", server, { props: { busy: true } });
  await pictures();
  await order1();
  await page.waitForFunction(() => window.__refused > 0);
  assert.equal((await order()).length, 1);
  await page.evaluateOnNewDocument(() => { (window as unknown as { __given: { over: { props: object } } }).__given.over.props = {}; });
  await reload();
  await sees(WORDS.waits);
  await press(WORDS.put);
  await noQuestion();
  assert.deepEqual(await picked(1), [{ kind: "ai", src: film(TILES[5]), clipDuration: 5, imageJobId: "image-1" }]);
  assert.deepEqual(await order(), []);
  paidOnce(server, 2);
  await close();
});
harness.check("AI: a browser that keeps nothing: still one order for one yes", async () => {
  for (const denied of ["localStorage", "both"]) {
    const server = studio({ turns: ["cut"] });
    const { page, pictures, order1, says: sees, press, picked, close } = await open("ready", server, failing);
    await pictures();
    await page.evaluate((all) => {
      const { setItem } = Storage.prototype;
      Storage.prototype.setItem = function (...given) { if (all || this === localStorage) throw new DOMException("full", "QuotaExceededError"); setItem.apply(this, given); };
    }, denied === "both");
    await order1();
    await sees(WORDS.lost);
    server.on();
    await press(WORDS.again);
    await picked(1);
    paidOnce(server, 2, true);
    await close();
  }
});
harness.check("AI: not there for a clip that cannot have it, nor while it is not known who asks", async () => {
  for (const [sample, props] of [["noAiPicture", {}], ["ready", { nobody: true }]] as const) {
    const { page, pictures, close } = await open(sample, studio(), { props });
    await pictures();
    assert.deepEqual(await page.$$eval(".pic-act", (all) => all.map((one) => one.textContent)), [WORDS.file]);
    await shoot(page, `no-ai-${sample}`);
    await page.setViewport({ width: PHONE[0], height: PHONE[1] });
    await shoot(page, `no-ai-${sample}`);
    await page.setViewport({ width: COMPUTER[0], height: COMPUTER[1] });
    await close();
  }
});

await harness.finish();
