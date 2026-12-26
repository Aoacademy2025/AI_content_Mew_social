/**
 * The new home page in a browser, on made-up prices and seats: the server's HTML is taken over whole, everything can be
 * read, reached and pressed in six windows, the sections do what they say, and nothing moves for who wants stillness.
 * Run: npm run verify:home-browser   (CLIP_SHOTS=<dir>, CLIP_ONLY=<words>: see `clip-browser-harness.mts`)
 */
import assert from "node:assert/strict";
import puppeteer, { type Page } from "puppeteer";
import { STORIES } from "../src/components/home/home-words";
import { contrast, focusOrder, land, lettering, openHarness, shoot, sidewaysScroll, targets } from "./clip-browser-harness.mts";
import { bundleStudio, hydrationProblems, serverHtml, studioHtml } from "./studio-browser-harness.mts";

/** `none`: no campaign. `long`: prices of five signs, which no plan has today. */
const PAGE = `
import HomePage from "./src/components/home/home-page";
const price = (name, month, holds, byMonth) => ({ name, month, holds: holds + " นาที ใน 30 วัน", byMonth });
const Home = ({ kind }) => <HomePage managed templates trialMinutes={15}
  prices={{ free: price("FREE", "฿0", 5, null), pro: price("PRO", { none: "฿499", long: "฿1,490" }[kind] ?? "฿250", 80, "฿599"), business: price("BUSINESS", { none: "฿825", long: "฿2,490" }[kind] ?? "฿413", 150, "฿990") }}
  founding={kind === "none" ? null : { remaining: 72, total: 100, percentOff: 50 }}
  proof={{ byChat: { count: 1234, period: "ช่วงทดสอบ" }, made: { count: 5678, period: "ช่วงทดสอบ" } }} />;
`;
const stubs = { "next/script": "export default function Script() { return null; }" };
const harness = await openHarness({ stubs, view: `${PAGE} const View = ({ props }) => <div data-clip-page="home"><Home kind={props.kind} /></div>;` });
const { check } = harness;
type Kind = "campaign" | "none" | "long";
const open = (size: readonly [number, number], kind: Kind = "campaign", moving = false) => harness.open("ready", { size, moving, props: { kind } });

/** Words that belong to a clip or a drawing, not to the page. */
const IN_PICTURES = ".hm-clip, .hm-sh, .hm-pile";
/** The band and the wall run out of the window on purpose. What waits outside is reached with the arrow keys. */
const RUNS_OUT = ".hm-band, .hm-wall";
const WAITS = "[data-sentence]:not([aria-current])";
const sectionOf = (page: Page, id: string) => page.evaluate((name) => document.getElementById(name)!.scrollIntoView({ block: "start", behavior: "instant" }), id);

/** Prices stand apart from each other, inside the screen of the cinema. */
const pricesApart = (page: Page) => page.evaluate(() => {
  const screen = document.querySelector(".hm-scrn")!.getBoundingClientRect();
  const boxes = [...document.querySelectorAll(".hm-pl")].map((plan) => {
    const range = document.createRange();
    const parts: DOMRect[] = [...plan.querySelectorAll("svg")].map((part) => part.getBoundingClientRect());
    const walk = document.createTreeWalker(plan, NodeFilter.SHOW_TEXT);
    for (let text = walk.nextNode(); text; text = walk.nextNode()) {
      if (text.parentElement!.closest(".sr-only, svg") || !text.textContent!.trim()) continue;
      range.selectNodeContents(text);
      parts.push(...range.getClientRects());
    }
    const drawn = parts.filter((part) => part.width > 1);
    return { name: plan.querySelector("h3")!.textContent, left: Math.min(...drawn.map((part) => part.left)), right: Math.max(...drawn.map((part) => part.right)), top: Math.min(...drawn.map((part) => part.top)), bottom: Math.max(...drawn.map((part) => part.bottom)) };
  });
  return boxes.flatMap((one, i) => [
    ...(one.left < screen.left || one.right > screen.right || one.top < screen.top || one.bottom > screen.bottom ? [`${one.name} leaves the screen`] : []),
    ...boxes.slice(i + 1).filter((two) => one.right > two.left + 1 && two.right > one.left + 1 && one.bottom > two.top + 1 && two.bottom > one.top + 1).map((two) => `${one.name} touches ${two.name}`),
  ]);
});

/**
 * Never two main buttons whole in the window: on a phone anywhere, else where a section fills the window. The sections
 * of a wide page are one screen each; a window that is taller than its sections shows parts of two.
 */
const mainButtons = (page: Page) => page.evaluate(async () => {
  const wrong: string[] = [];
  const steps = innerWidth > 760
    ? [...document.querySelectorAll<HTMLElement>(".hm-stage, .hm-ss")].filter((part) => part.offsetHeight >= innerHeight - 1).map((part) => part.getBoundingClientRect().top + scrollY)
    : Array.from({ length: Math.ceil(document.documentElement.scrollHeight / 160) }, (_, i) => i * 160);
  for (const y of steps) {
    scrollTo({ top: y, behavior: "instant" });
    // The bar of a phone answers to what has come into sight.
    await new Promise((done) => setTimeout(done, 60));
    const whole = [...document.querySelectorAll("[data-main]")].filter((button) => {
      const box = button.getBoundingClientRect();
      return button.checkVisibility() && box.height > 0 && box.top >= 0 && box.bottom <= innerHeight;
    });
    if (whole.length > 1) wrong.push(`${whole.map((button) => button.textContent).join(" + ")} at ${Math.round(y)}`);
  }
  scrollTo({ top: 0, behavior: "instant" });
  return wrong;
});

check("the server's page is taken over whole", async () => {
  const { appJs, appCss } = await bundleStudio(`${PAGE} const tree = <Home kind={new URLSearchParams(location.search).get("kind")} />;`, stubs);
  const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    let server = "";
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname === "/app.js") return void request.respond({ contentType: "text/javascript", body: appJs });
      if (pathname === "/app.css") return void request.respond({ contentType: "text/css", body: appCss });
      if (request.resourceType() === "document") return void request.respond({ contentType: "text/html", body: studioHtml(server) });
      return void request.respond({ status: 404, body: "" });
    });
    for (const [address, width] of [["/", 1440], ["/", 390], ["/?kind=none", 390]] as const) {
      await page.setViewport({ width, height: 800 });
      server = "";
      await page.goto(`http://studio.test${address}`, { waitUntil: "load" });
      server = (await serverHtml(page, [address]))[address];
      assert.match(server, /เหลือ|ราคา/);
      await page.goto(`http://studio.test${address}`, { waitUntil: "load" });
      await page.waitForFunction(() => Object.keys(document.querySelector("#root main")!).some((key) => key.startsWith("__react")));
      assert.deepEqual(await hydrationProblems(page), [], `${address} at ${width}`);
    }
  } finally { await browser.close(); }
});

const SIZES = [[1440, 900], [1366, 600], [1024, 768], [390, 844], [360, 640], [768, 1024]] as const;
for (const size of SIZES) {
  check(`everything can be read and pressed at ${size.join("x")}`, async () => {
    const { page, close } = await open(size);
    await shoot(page, "home");
    assert.deepEqual({
      sideways: await sidewaysScroll(page, RUNS_OUT), targets: await targets(page, WAITS), lettering: await lettering(page, IN_PICTURES), prices: await pricesApart(page), main: await mainButtons(page),
    }, { sideways: [], targets: [], lettering: [], prices: [], main: [] });
    await close();
  });
}
for (const [size, kind] of [[[1440, 900], "campaign"], [[390, 844], "campaign"], [[1440, 900], "none"], [[390, 844], "none"]] as const) {
  check(`the words stand out, ${kind} at ${size[0]}`, async () => {
    const { page, close } = await open(size, kind);
    // The bar of a phone lies over what is read behind it: the two are looked at one after the other.
    const bar = await page.addStyleTag({ content: ".hm-sbar{display:none!important}" });
    // Without a campaign only the prices look different.
    assert.deepEqual(await contrast(page, `${IN_PICTURES}, ${WAITS}${kind === "none" ? ", .hm-stage, .hm-ss:not(#pricing), .hm-foot" : ""}`), []);
    await sectionOf(page, "how");
    if (size[0] < 761 && kind === "campaign") {
      await page.evaluate(() => document.querySelector<HTMLElement>('.hm-lines [data-sentence="0"]')!.click());
      await speaks(page, 0, 0);
      await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>("#how video")?.readyState ?? 0) > 1);
      // The paper shows three rows; the copies below them are cut off, over the letters of the button.
      assert.deepEqual(await contrast(page, `${IN_PICTURES}, main > :not(.hm-more), .hm-ss:not(#how), .hm-foot, .hm-lines > :nth-child(n+4)`), [], "the sentences that wait");
      await sectionOf(page, "chat");
      await bar.evaluate((style) => (style as Element).remove());
      await page.waitForSelector(".hm-sbar");
      assert.deepEqual(await contrast(page, "main, .hm-foot"), [], "the bar");
    }
    await close();
  });
}
check("the Tab key reaches everything and shows where it is", async () => {
  for (const size of [SIZES[0], SIZES[3]]) {
    const { page, close } = await open(size);
    assert.deepEqual((await focusOrder(page, WAITS)).problems, [], `at ${size[0]}`);
    await close();
  }
});

check("without a campaign no word, seat or yellow of it is left", async () => {
  for (const size of SIZES) {
    const { page, close } = await open(size, "none");
    const left = await page.evaluate(() => ({
      words: /ผู้ก่อตั้ง|ที่นั่ง|50%/.exec(document.querySelector("main")!.innerText)?.[0] ?? "",
      cinema: document.querySelectorAll("[class*='cn-'], [data-hall], [data-seat]").length,
      ground: getComputedStyle(document.querySelector("#pricing")!).backgroundColor,
    }));
    assert.deepEqual({ words: left.words, cinema: left.cinema }, { words: "", cinema: 0 });
    assert.notEqual(left.ground, "rgb(255, 196, 0)");
    await sectionOf(page, "pricing");
    await shoot(page, "no-campaign");
    assert.deepEqual([await sidewaysScroll(page, RUNS_OUT), await pricesApart(page)], [[], []], `at ${size.join("x")}`);
    await close();
  }
});
check("the hall has as many seats as the campaign", async () => {
  for (const size of [SIZES[0], SIZES[1], SIZES[3], SIZES[4]]) {
    const { page, close } = await open(size);
    await sectionOf(page, "pricing");
    await shoot(page, "pricing");
    const seats = await page.evaluate(() => {
      const kinds = [...document.querySelectorAll("#pricing [data-hall] [data-seat]")].map((seat) => seat.getAttribute("data-seat"));
      return { all: kinds.length, free: kinds.filter((kind) => kind === "free").length };
    });
    assert.deepEqual(seats, { all: 100, free: 72 }, `at ${size.join("x")}`);
    await close();
  }
});
check("a window of one pixel does not take the page down, and the seats are there when it has its size again", async () => {
  const { page, close } = await open(SIZES[0]);
  const seats = (count: number) => page.waitForFunction((wanted) => document.querySelectorAll("#pricing [data-hall] [data-seat]").length === wanted, { timeout: 15_000 }, count);
  await seats(100);
  for (const [width, height] of [[1, 1], [4, 4]]) {
    await page.setViewport({ width, height });
    await seats(0);
    await page.setViewport({ width: 1440, height: 900 });
    await seats(100);
  }
  await close();
});
check("long prices fit too", async () => {
  for (const size of SIZES) {
    const { page, close } = await open(size, "long");
    assert.deepEqual([await sidewaysScroll(page, RUNS_OUT), await pricesApart(page)], [[], []], `at ${size.join("x")}`);
    await close();
  }
});

const sentence = (page: Page) => page.evaluate(() => {
  const shown = [...document.querySelectorAll<HTMLElement>("#how [aria-current]")].filter((node) => node.checkVisibility({ visibilityProperty: true }) && node.getBoundingClientRect().width > 0);
  return { now: shown.map((node) => Number(node.dataset.sentence)), subtitle: document.querySelector("#how .hm-cap")!.textContent!, paper: document.querySelector<HTMLElement>("#how")!.style.getPropertyValue("--p") };
});
/** The subtitle in the clip is one of the cards of the sentence that is marked on the paper. */
async function speaks(page: Page, story: number, wanted: number) {
  await page.waitForFunction((n) => document.querySelector(`#how [aria-current][data-sentence="${n}"]`), {}, wanted);
  const { now, subtitle } = await sentence(page);
  assert.deepEqual(now, [wanted]);
  assert.ok(STORIES[story].sentences[wanted].cards.some((card) => card.text === subtitle), `"${subtitle}" is said in sentence ${wanted}`);
}
check("the paper is pulled, pressed and moved with the arrow keys", async () => {
  // Still, so that the film does not walk on by itself.
  const { page, close } = await open([1440, 900]);
  await sectionOf(page, "how");
  await page.evaluate(() => document.querySelector<HTMLElement>('.hm-trk [data-sentence="0"]')!.click());
  await speaks(page, 0, 0);
  await page.focus('.hm-trk [data-sentence="0"]');
  await page.keyboard.press("ArrowRight");
  await speaks(page, 0, 1);
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.sentence), "1", "the focus goes along");
  await page.keyboard.press("ArrowLeft");
  await speaks(page, 0, 0);
  const cell = await page.$eval(".hm-trk > *", (node) => { const box = node.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2, width: (node as HTMLElement).offsetWidth }; });
  await page.mouse.move(cell.x, cell.y);
  await page.mouse.down();
  await page.mouse.move(cell.x - cell.width * .6, cell.y, { steps: 6 });
  await page.mouse.move(cell.x - cell.width * .95, cell.y, { steps: 6 });
  await page.mouse.up();
  await speaks(page, 0, 1);
  await page.waitForFunction(() => document.querySelector<HTMLElement>("#how")!.style.getPropertyValue("--p") === "1");
  await page.click(".hm-nx");
  await speaks(page, 0, 2 % STORIES[0].sentences.length);
  for (const [i, story] of STORIES.entries()) {
    await page.evaluate((n) => document.querySelectorAll<HTMLElement>(".hm-pick button")[n].click(), i);
    await page.waitForFunction((film) => document.querySelector("#how video")?.getAttribute("src") === film, {}, story.film);
    assert.deepEqual(await page.$$eval(".hm-pick button", (all) => all.map((button) => button.getAttribute("aria-pressed"))), STORIES.map((_, k) => String(k === i)));
    await speaks(page, i, 0);
  }
  await close();
});
check("on a phone a sentence is pressed", async () => {
  const { page, close } = await open([390, 844]);
  await sectionOf(page, "how");
  // The next sentence is the one below: a copy of the first, which runs on and then lies there as the first.
  await page.click('.hm-lines [data-sentence="0"][aria-hidden]');
  await speaks(page, 0, 0);
  await page.waitForFunction(() => document.querySelector('.hm-lines [data-sentence="0"]:not([aria-hidden])[aria-current]'));
  await page.click('.hm-lines [data-sentence="1"]:not([aria-hidden])');
  await speaks(page, 0, 1);
  await page.focus('.hm-lines [data-sentence="1"]:not([aria-hidden])');
  await page.keyboard.press("ArrowUp");
  await speaks(page, 0, 0);
  await close();
});
check("the film waits for who stands on a sentence with the keyboard", async () => {
  const { page, close } = await open([1440, 900], "campaign", true);
  await sectionOf(page, "how");
  const runs = () => page.waitForFunction(() => { const film = document.querySelector<HTMLVideoElement>("#how video"); return !!film && film.readyState > 1 && !film.paused; });
  await runs();
  await page.keyboard.press("Tab");
  await page.focus(".hm-trk [aria-current]:not([aria-hidden])");
  // At once, and not because it came to its end.
  assert.deepEqual(await page.$eval("#how video", async (node) => {
    const film = node as HTMLVideoElement;
    const at = film.currentTime;
    await new Promise((done) => setTimeout(done, 400));
    return { waits: film.paused && !film.ended, moved: film.currentTime - at > .05 };
  }), { waits: true, moved: false });
  await page.keyboard.press("Tab");
  await runs();
  await close();
});
check("paper, picture and subtitle stay together while the film runs", async () => {
  const { page, close } = await open([1440, 900], "campaign", true);
  await sectionOf(page, "how");
  await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>("#how video")?.currentTime ?? 0) > 0 && !document.querySelector<HTMLVideoElement>("#how video")!.paused);
  const seen = await page.evaluate(async () => {
    const found = new Set<string>();
    const until = performance.now() + 5_000;
    while (performance.now() < until && found.size < 3) {
      await new Promise((done) => requestAnimationFrame(done));
      found.add(JSON.stringify([Number(document.querySelector<HTMLElement>("#how .hm-trk [aria-current]")?.dataset.sentence ?? -1), document.querySelector("#how .hm-cap")!.textContent]));
    }
    return [...found].map((one) => JSON.parse(one) as [number, string]);
  });
  assert.ok(seen.length >= 2, "the words move on with the film");
  for (const [i, words] of seen) assert.ok(STORIES[0].sentences[i]?.cards.some((card) => card.text === words), `"${words}" belongs to sentence ${i}`);
  await close();
});

const wall = (page: Page) => page.$$eval(".hm-col", (all) => all.map((column) => Math.round(new DOMMatrix(getComputedStyle(column).transform).m41 / (column as HTMLElement).offsetWidth * 100) / 100));
check("the wall of clips moves one whole clip at a time", async () => {
  const { page, close } = await open([1440, 900]);
  await sectionOf(page, "works");
  const start = await wall(page);
  const moved = (by: number) => page.waitForFunction((first, step) => {
    const column = document.querySelector<HTMLElement>(".hm-col")!;
    return Math.abs(new DOMMatrix(getComputedStyle(column).transform).m41 / column.offsetWidth - (first - step)) < .01;
  }, {}, start[0], by);
  await page.focus(".hm-wall");
  await page.keyboard.press("ArrowRight");
  await moved(1);
  await page.keyboard.press("ArrowLeft");
  await moved(0);
  const box = await page.$eval(".hm-col:nth-child(2)", (node) => { const { left, top, width, height } = node.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 3, width }; });
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x - box.width * .7, box.y, { steps: 8 });
  await new Promise((done) => setTimeout(done, 120));
  await page.mouse.move(box.x - box.width * .7 - 1, box.y);
  await page.mouse.up();
  await new Promise((done) => setTimeout(done, 200));
  assert.deepEqual(await wall(page), start.map((_, clip) => start[(clip + start.length - 1) % start.length]), "it stops on a whole clip, one further");
  await close();
});

check("a layer can be taken off, and the pencil changes the word in the sheet and in the clip", async () => {
  for (const size of [SIZES[0], SIZES[3]]) {
    const { page, close } = await open(size);
    await sectionOf(page, "all");
    for (const n of [1, 2, 3, 4]) {
      await page.evaluate((i) => document.querySelector<HTMLElement>(`.hm-l${i}`)!.click(), n);
      await page.waitForFunction((i) => document.querySelector(`.hm-l${i}`)!.getAttribute("aria-pressed") === "false" && document.querySelector(".hm-fin")!.classList.contains(`hm-no${i}`), {}, n);
      await page.evaluate((i) => document.querySelector<HTMLElement>(`.hm-l${i}`)!.click(), n);
      await page.waitForFunction((i) => !document.querySelector(".hm-fin")!.classList.contains(`hm-no${i}`), {}, n);
    }
    const words = () => page.evaluate(() => [document.querySelector(".hm-pill em")!.textContent, document.querySelector(".hm-fin .hm-cap em")!.textContent]);
    const before = await words();
    await page.focus(".hm-pencil");
    await page.keyboard.press("Enter");
    await page.waitForFunction((old) => document.querySelector(".hm-pill em")!.textContent !== old, {}, before[0]);
    const after = await words();
    assert.equal(after[0], after[1]);
    await close();
  }
});

check("a question opens and closes the one before", async () => {
  const { page, close } = await open([1440, 900]);
  await sectionOf(page, "faq");
  const opened = () => page.$$eval(".hm-qs > details[name]", (all) => all.flatMap((one, i) => (one as HTMLDetailsElement).open ? [i] : []));
  assert.deepEqual(await opened(), [0]);
  await page.click(".hm-qs > details:nth-of-type(3) > summary");
  await page.waitForFunction(() => document.querySelector<HTMLDetailsElement>(".hm-qs > details:nth-of-type(3)")!.open);
  assert.deepEqual(await opened(), [2]);
  await page.focus(".hm-others > summary");
  await page.keyboard.press("Enter");
  assert.ok(await page.$eval(".hm-others", (node) => (node as HTMLDetailsElement).open && node.querySelectorAll("details").length > 3));
  await close();
});

check("the menu of a phone opens, and Escape gives the focus back", async () => {
  const { page, close } = await open([390, 844]);
  await page.click(".hm-mb");
  await page.waitForSelector(".hm-mm[open] a");
  await land(page);
  await shoot(page, "menu");
  assert.deepEqual(await targets(page, "main > :not(.hm-stage), .hm-box > :not(.hm-top), .hm-foot"), []);
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.evaluate(() => [document.querySelector<HTMLDetailsElement>(".hm-mm")!.open, document.activeElement?.className]), [false, "hm-mb"]);
  await page.click(".hm-mb");
  await page.mouse.click(195, 700);
  assert.equal(await page.$eval(".hm-mm", (node) => (node as HTMLDetailsElement).open), false);
  await close();
});
check("the bar of a phone comes after the first screen and goes at a main button", async () => {
  const { page, close } = await open([390, 844]);
  assert.equal(await page.$(".hm-sbar"), null);
  await sectionOf(page, "chat");
  await page.waitForSelector(".hm-sbar");
  await page.evaluate(() => document.querySelector("#start [data-main]")!.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.waitForFunction(() => !document.querySelector(".hm-sbar"));
  await close();
});

check("nothing moves for who wants stillness", async () => {
  const { page, close } = await open([390, 844]);
  for (const id of ["how", "works", "chat", "all", "pricing", "faq", "start"]) {
    await sectionOf(page, id);
    await page.evaluate(() => new Promise((done) => setTimeout(done, 120)));
    const moves = await page.evaluate(() => [...document.querySelectorAll("video")].map((film) => film.src)
      .concat(document.getAnimations().filter((one) => one.playState === "running" && one.effect?.getComputedTiming().endTime === Infinity).map((one) => (one as CSSAnimation).animationName)));
    assert.deepEqual(moves, [], `at ${id}`);
  }
  assert.equal(await page.$(".hm-stop"), null, "and there is nothing to stop");
  await close();
});
check("one press stops every clip of the page, and one press starts them again", async () => {
  for (const size of [[1440, 900], [390, 844]] as const) {
    const { page, close } = await open(size, "campaign", true);
    const running = () => page.evaluate(() => [...document.querySelectorAll("video")].filter((film) => !film.paused).length);
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLVideoElement>(".hm-pile video")].some((film) => !film.paused));
    await shoot(page, "stop");
    await page.click(".hm-pile-stop button");
    await page.waitForFunction(() => [...document.querySelectorAll("video")].every((film) => film.paused));
    assert.equal(await page.$eval(".hm-pile-stop button", (node) => node.getAttribute("aria-label")), "ให้คลิปเคลื่อนไหวต่อ");
    const shown = () => page.$eval(".hm-sheet[data-p='0'] img", (node) => (node as HTMLImageElement).src);
    const before = await shown();
    await new Promise((done) => setTimeout(done, 6800)); // longer than a clip stays on top
    assert.deepEqual([await shown(), await running()], [before, 0], "the pile rests");
    await sectionOf(page, "works");
    await page.waitForFunction(() => document.querySelectorAll("#works video").length > 0);
    const rest = await wall(page);
    await new Promise((done) => setTimeout(done, 4000)); // longer than the wall rests between two clips
    assert.deepEqual([await wall(page), await running()], [rest, 0], "the wall rests too");
    await shoot(page, "stopped-wall");
    await page.click(".hm-wall-stop button");
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLVideoElement>("#works video")].some((film) => !film.paused));
    await page.waitForFunction((first) => {
      const column = document.querySelector<HTMLElement>(".hm-col")!;
      return Math.abs(new DOMMatrix(getComputedStyle(column).transform).m41 / column.offsetWidth - first) > .5;
    }, {}, rest[0]);
    await close();
  }
});
check("only what is on the screen is fetched", async () => {
  const { page, close } = await open([390, 844], "campaign", true);
  await page.waitForFunction(() => document.querySelector<HTMLVideoElement>(".hm-pile video")?.readyState === 4);
  const files = () => page.evaluate(() => performance.getEntriesByType("resource").map((entry) => new URL(entry.name).pathname).filter((name) => name.startsWith("/home/")));
  const first = await files();
  assert.deepEqual(first.filter((name) => /\/(clips|works)\/.*mp4$/.test(name)), [], "no film of a later section");
  assert.ok(await page.evaluate(() => [...document.querySelectorAll("video")].every((film) => film.closest(".hm-stage"))));
  await sectionOf(page, "works");
  await page.waitForFunction(() => document.querySelectorAll("#works video").length > 0);
  assert.ok((await page.$$("#works video")).length < 8, "and of the wall only the clips that are near");
  await close();
});

await harness.finish();
