import assert from "node:assert/strict";
import { type Page } from "puppeteer";
import { contrast, focusOrder, land, shoot } from "./clip-browser-harness.mts";
import { measureTimeline, openTimelineHarness, TIMELINE_SIZES } from "./timeline-browser-harness.mts";
import { openTimelineStudio } from "./timeline-studio-harness.mts";
import { openTimeline } from "./fixtures/timeline-editor";

const { open, check, finish } = await openTimelineHarness({ parts: `
  import { Timeline } from "./src/app/(dashboard)/video-editor/_v2/timeline/Timeline";
  const MiddleBar = ({ model }) => {
    const remove = model.chosen?.commands.find(c => c.id === "caption-delete");
    return model.name === "ทดสอบลบ" && remove ? <button id="delete-caption" onClick={remove.run}>ลบ</button> : null;
  };
  const parts = { Timeline, MiddleBar, PhoneEditor: ({ model }) => {
    const all = model.panel.tab === "music";
    return <div style={{height: all ? 384 : 175}}>
      <Timeline phone model={model} rows={all ? ["pictures","captions","headline","presenter","voice","music"] : ["pictures","captions"]} />
    </div>;
  } };` });
const mayScroll = ".tr-scroll";
const caption = (i: number) => `.tr-card[data-card-id="caption-${i}"]`;
const picture = (i: number) => `.tr-card[data-card-id="picture-${i}"]`;
const edge = (end = true) => `.tr-edge[data-edge="${end ? "end" : "start"}"]`;
const count = (page: Page, selector: string) => page.$$eval(selector, nodes => nodes.length);
const box = (page: Page, selector: string) => page.$eval(selector, node => node.getBoundingClientRect().toJSON() as DOMRect);
const at = async (page: Page, selector: string, share = .5) => {
  const { x, y, width, height } = await box(page, selector);
  return { x: x + width * share, y: y + height / 2 };
};

/** Only the ruler numeral crossed by the playhead may lose contrast. Verify
 * that it passes with the line out of the way, leaving all other checks intact. */
async function measureStrip(page: Page) {
  const issues = await measureTimeline(page, { mayScroll });
  if (!issues.contrast) return issues;
  const crossed = await page.evaluate(() => {
    const x = document.querySelector(".tr-line")!.getBoundingClientRect().left;
    return [...document.querySelectorAll(".tr-ruler span[data-major]")].flatMap(node => {
      const r = document.createRange();
      r.selectNodeContents(node);
      const { left, right } = r.getBoundingClientRect();
      return left < x + 2 && right > x - 2 ? [node.textContent] : [];
    });
  });
  if (!crossed.length) return issues;
  const hide = await page.addStyleTag({ content: ".tr-line { visibility: hidden }" });
  try {
    const remaining = await contrast(page);
    issues.contrast = [...new Set([...remaining, ...issues.contrast.filter(problem => {
      const time = /^"(\d+:\d{2}(?:\.\d)?)" has a contrast of /.exec(problem)?.[1];
      return !time || !crossed.includes(time);
    })])];
    if (!issues.contrast.length) delete issues.contrast;
  } finally {
    await hide.evaluate(node => node.remove());
  }
  return issues;
}

check("the seven widths, with switches and chosen caption", async () => {
  const { page, close, change } = await open("presenterCanHide", {
    desk: { selection: { row: "captions", id: "caption-3" } }, timeMs: 4400,
  });
  for (const [width, height] of TIMELINE_SIZES) {
    await page.setViewport({ width, height });
    await change({ desk: { zoom: width < 1024 ? .55 : 0 } });
    await shoot(page, "timeline");
    const failures = await measureStrip(page);
    assert.deepEqual(failures, {}, JSON.stringify({ width, failures }));
  }
  await close();
});

check("Tab reaches every visible caption when the strip starts in the gap after a card", async () => {
  const { page, close } = await open("presenterCanHide", {
    size: [768, 1024], desk: { zoom: .55, selection: { row: "captions", id: "caption-3" } }, timeMs: 4400,
  });
  // One pixel of the two-pixel gap remains. The previous caption is entirely off screen.
  await page.$eval(caption(0), (first) => {
    const strip = first.closest(".tr-scroll")!;
    strip.scrollLeft += first.getBoundingClientRect().right - strip.getBoundingClientRect().left + 1;
  });
  await land(page);
  const visible = await page.evaluate(() => {
    const { left, right } = document.querySelector(".tr-scroll")!.getBoundingClientRect();
    return [...document.querySelectorAll('[data-track="captions"] .tr-card')].filter((card) => {
      const box = card.getBoundingClientRect();
      return box.right > left && box.left < right;
    }).map((card) => card.getAttribute("aria-label")!);
  });
  assert.ok(visible.some((name) => name.startsWith("ซับ 6 ")));
  const { order, problems } = await focusOrder(page);
  assert.deepEqual(problems, []);
  assert.deepEqual(order.filter((name) => visible.includes(name)), visible);
  await close();
});

check("mouse: take over, retreat, Escape, commit once and undo", async () => {
  const { page, now, change, calls, close } = await open("normal", { desk: { snap: false } });
  await page.click(caption(3));
  const initial = (await now()).model.rows.captions.cards;
  const { x, y } = await at(page, edge());
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y, { steps: 5 });
  const px = ((await box(page, mayScroll)).width - 36) / 18700;
  await land(page);
  assert.ok(Math.abs((await box(page, caption(4))).width + 2 - px * 300) < 1);
  assert.ok(Math.abs((await box(page, caption(3))).right + 2 - (await box(page, caption(4))).left) < 1);
  assert.equal(await count(page, ".tr-guide"), 1);
  await page.mouse.move(x - 30, y);
  await land(page);
  assert.ok(Math.abs((await box(page, caption(4))).width + 2 - px * 689) < 1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.deepEqual((await now()).model.rows.captions.cards, initial);
  assert.equal((await calls("drag.cancel")).length, 1);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 60, y, { steps: 6 });
  await page.mouse.up();
  assert.equal((await calls("drag.commit")).length, 1);
  const before = (await now()).model.rows.captions.cards[3];
  assert.ok(before.endMs < initial[3].endMs);
  assert.equal(before.endMs % 10, 0);
  await page.keyboard.down("Control");
  await page.keyboard.press("z");
  await page.keyboard.up("Control");
  assert.deepEqual((await now()).model.rows.captions.cards, initial);
  await change({ timeMs: 6000, desk: { snap: true } });
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 18, y);
  await land(page);
  assert.equal(await count(page, ".tr-guide[data-snap]"), 1);
  await page.keyboard.down("Alt");
  await page.mouse.move(x - 17, y);
  await page.mouse.up();
  assert.notEqual((await now()).model.rows.captions.cards[3].endMs, 6000);
  await page.keyboard.up("Alt");
  await close();
});

check("keyboard: both picture edges, headline, caption and whole card in a gap", async () => {
  const { page, now, close } = await open("chosenPicture");
  const press = async (selector: string, key: "ArrowLeft" | "ArrowRight", long = false) => {
    await page.focus(selector);
    if (long) await page.keyboard.down("Shift");
    await page.keyboard.press(key);
    if (long) await page.keyboard.up("Shift");
  };
  await press(edge(), "ArrowRight");
  await press(edge(false), "ArrowLeft", true);
  const pictures = (await now()).model.rows.pictures.cards;
  assert.equal(pictures[1].endMs, 6400);
  assert.equal(pictures[2].startMs, 6400);
  assert.equal(pictures[0].endMs, 2200);
  assert.equal(pictures[1].startMs, 2200);
  await page.click('[data-row="headline"]');
  const end = (await now()).model.rows.headline.cards[0].endMs;
  await press(edge(), "ArrowRight");
  assert.equal((await now()).model.rows.headline.cards[0].endMs, end + 100);
  await page.click(caption(3));
  await press(edge(), "ArrowLeft", true);
  await press(caption(3), "ArrowRight");
  const card = (await now()).model.rows.captions.cards[3];
  assert.deepEqual([card.startMs, card.endMs], [3300, 5400]);
  await press(caption(3), "ArrowRight", true);
  const after = (await now()).model.rows.captions.cards[3];
  assert.deepEqual([after.startMs, after.endMs], [4200, 6300]);
  await close();
});

check("zoom, ruler, paging, map and a clock tick with no row changes", async () => {
  const { page, now, close, change } = await open("normal", { timeMs: 6500 });
  const line = () => box(page, ".tr-line").then(b => b.x);
  const before = await line();
  await change({ desk: { zoom: .75 } });
  assert.ok(Math.abs(before - await line()) < 1);
  const scroll = () => page.$eval(mayScroll, node => node.scrollLeft);
  const problems = await measureStrip(page);
  assert.deepEqual(problems, {}, JSON.stringify(problems));
  const left = await scroll();
  await page.click(".tr-pages button:last-child");
  assert.ok(await scroll() > left);
  await page.click(".tr-pages button:first-child");
  const thumb = await at(page, ".tr-thumb");
  const from = await scroll();
  await page.mouse.move(thumb.x, thumb.y);
  await page.mouse.down();
  await page.mouse.move(thumb.x + 90, thumb.y);
  await page.mouse.up();
  assert.ok(await scroll() > from);
  await page.focus(".tr-map");
  await page.keyboard.press("Home");
  assert.equal(await scroll(), 0);
  await change({ desk: { zoom: 0 } });
  const ruler = await box(page, mayScroll);
  await page.mouse.click(ruler.x + 8 + (ruler.width - 36) / 2, ruler.y + 12);
  assert.ok(Math.abs((await now()).timeMs - 9350) < 20);
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>(".tr-film i")].every(node => node.style.backgroundImage));
  const changes = await page.evaluate(async () => {
    let writes = 0;
    const observer = new MutationObserver(records => { writes += records.length; });
    document.querySelectorAll(".tr-row").forEach(row => observer.observe(row, { attributes: true, childList: true, subtree: true }));
    window.__timeline.change({ timeMs: 9800 });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    observer.disconnect();
    return writes;
  });
  assert.equal(changes, 0);
  await close();
});

check("music off remembers the song, unavailable switches and joints say why", async () => {
  const song = await open("musicOff");
  const title = (await song.now()).model.rows.music.cards[0].title;
  assert.equal(await count(song.page, '[data-track="music"][data-quiet] .tr-card'), 1);
  await song.page.click('[role=switch][aria-label="เพลง"]');
  assert.equal((await song.now()).model.music.isOn, true);
  assert.equal((await song.now()).model.rows.music.cards[0].title, title);
  await song.close();
  for (const [name, selector] of [["presenterCannotHide", '[role=switch][aria-label="พิธีกร"]'], ["puttingPicturesIn", edge()]] as const) {
    const { page, close, now } = await open(name);
    const reason = await page.$eval(selector, node => node.getAttribute("title"));
    await page.click(selector);
    assert.ok(reason);
    assert.equal((await now()).model.said?.words, reason);
    await close();
  }
});

check("preview uses the copy, marks the interval and makes no edit", async () => {
  for (const sample of ["previewDelete", "previewMerge", "previewShorter", "previewLastLonger", "previewNoMusic", "previewNoHeadline"] as const) {
    const { page, now, calls, close } = await open(sample);
    const { model } = await now();
    const preview = model.commandPreview.shown!;
    const rows = preview.done?.rows ?? model.rows;
    for (const row of ["captions", "music", "headline"] as const) {
      assert.equal(await count(page, `[data-track="${row}"] .tr-card`), rows[row].cards.length);
    }
    assert.equal(await count(page, ".tr-mark"), Number(!!preview.mark));
    if (preview.mark) assert.equal(await page.$eval(".tr-mark", node => node.textContent), preview.mark.words ?? "");
    if (preview.mark?.strip) assert.ok(await count(page, ".tr-mark .tr-film i"));
    assert.deepEqual(await calls("drag.change"), []);
    await close();
  }
});

check("touch: pan under a fixed line, drag an edge, cancel with another finger", async () => {
  const { page, now, calls, close } = await open("normal", { size: [390, 844], timeMs: 4400, desk: { zoom: .55 } });
  await page.setViewport({ width: 390, height: 844, hasTouch: true });
  await land(page);
  const client = await page.createCDPSession();
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: number[][]) =>
    client.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const y = (await at(page, picture(1))).y;
  await touch("touchStart", [210, y]);
  await touch("touchMove", [120, y]);
  await touch("touchEnd");
  await land(page);
  assert.ok((await now()).timeMs > 5000);
  assert.equal((await box(page, ".tr-line")).x, 195);
  const card = await at(page, caption(3));
  await page.touchscreen.tap(card.x, card.y);
  await land(page);
  assert.equal((await now()).model.selection?.id, "caption-3");
  const handle = await at(page, edge());
  const point = (by: number) => [handle.x + by, handle.y];
  await touch("touchStart", point(0));
  await touch("touchMove", point(-6));
  await land(page);
  assert.equal((await calls("drag.start")).length, 0);
  await touch("touchMove", point(-45));
  await land(page);
  assert.ok((await at(page, edge())).x < handle.x - 30);
  await touch("touchStart", point(-45), point(-110));
  await touch("touchEnd");
  assert.equal((await calls("drag.cancel")).length, 1);
  assert.equal((await now()).model.rows.captions.cards[3].endMs, 6300);
  await touch("touchStart", point(0));
  await touch("touchMove", point(-45));
  await touch("touchEnd");
  assert.equal((await calls("drag.commit")).length, 1);
  assert.ok((await now()).model.rows.captions.cards[3].endMs < 6300);
  await close();
});

check("150 pictures and 300 captions: visible cards and drag script time", async () => {
  const { model } = openTimeline("tenMinutes").now();
  const captions = model.words.captions.slice(0, 300).map((c, i) => ({ ...c, startMs: i * 2000, endMs: (i + 1) * 2000 }));
  const { page, now, change, close } = await open("tenMinutes", {
    clip: { captions, captionIds: captions.map((_, i) => "caption-" + i) }, timeMs: 300500,
  });
  const rows = (await now()).model.rows;
  assert.deepEqual([rows.pictures.cards.length, rows.captions.cards.length], [150, 300]);
  assert.equal(await count(page, '[data-track="captions"] [data-band]'), 1);
  await change({ desk: { zoom: .75, snap: false, selection: { row: "captions", id: "caption-150" } } });
  assert.ok(await count(page, '[data-track="pictures"] .tr-card') < 8);
  assert.ok(await count(page, '[data-track="captions"] .tr-card') < 14);
  const { x, y } = await at(page, edge());
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>(".tr-film i")].every(node => node.style.backgroundImage));
  const client = await page.createCDPSession();
  await client.send("Performance.enable");
  const script = async () => (await client.send("Performance.getMetrics")).metrics.find(m => m.name === "ScriptDuration")!.value * 1000;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const times = [];
  for (let i = 1; i <= 30; i++) {
    const before = await script();
    await page.mouse.move(x + 3 * i, y);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    times.push(await script() - before);
  }
  await page.mouse.up();
  assert.ok((await now()).model.rows.captions.cards[150].endMs > 302000);
  times.sort((a, b) => a - b);
  console.log(`Drag script ms/frame (30 frames): median ${times[15].toFixed(2)}, p95 ${times[28].toFixed(2)}, max ${times[29].toFixed(2)}`);
  assert.ok(times[29] < 16, JSON.stringify(times));
  await close();
});

check("all widths: touch, mouse, keys, centred phone line and all rows", async () => {
  const { page, change, now, close } = await open("presenterCanHide");
  for (const [width, height] of TIMELINE_SIZES) {
    const phone = width < 1024;
    await page.setViewport({ width, height, hasTouch: true });
    await change({ desk: { zoom: phone ? .55 : 0, tab: "style", selection: null }, timeMs: 4400 });
    const point = await at(page, caption(3));
    await page.touchscreen.tap(point.x, point.y);
    await land(page);
    assert.equal((await now()).model.selection?.id, "caption-3", String(width));
    const was = (await now()).model.rows.captions.cards[3].endMs;
    await page.focus(edge());
    await page.keyboard.press("ArrowLeft");
    assert.equal((await now()).model.rows.captions.cards[3].endMs, was - 100);
    await page.keyboard.press("ArrowRight");
    await page.mouse.click(point.x,  (await at(page, picture(1))).y);
    assert.equal((await now()).model.selection?.row, "pictures");
    if (phone) {
      await change({ desk: { tab: "music", selection: null } });
      assert.equal(await count(page, ".tr-row"), 6);
      assert.equal(await count(page, "[data-te-switch]"), 4);
      await shoot(page, "all-rows");
      const issues = await measureStrip(page);
      assert.deepEqual(issues, {}, JSON.stringify({ width, issues }));
    }
  }
  await close();
});

check("five seconds, pen drag and no presenter", async () => {
  const { page, calls, close } = await open("normal", { model: { transport: { durationMs: 5000 } } });
  assert.equal(await count(page, ".tr-row"), 5);
  assert.equal(await count(page, ".tr-map"), 0);
  assert.equal(await count(page, '[data-track=pictures] .tr-card'), 2);
  await page.click(picture(0));
  const { x, y } = await at(page, edge());
  const client = await page.createCDPSession();
  const point = { x, y, pointerType: "pen" as const, button: "left" as const };
  await client.send("Input.dispatchMouseEvent", { ...point, type: "mousePressed", buttons: 1 });
  await client.send("Input.dispatchMouseEvent", { ...point, type: "mouseMoved", x: x + 80, buttons: 1 });
  await client.send("Input.dispatchMouseEvent", { ...point, type: "mouseReleased", x: x + 80 });
  assert.equal((await calls("drag.commit")).length, 1);
  await close();
});

check("one reader, waiting file, serial seeks, 96 px frames, pause and teardown", async () => {
  const { page, change, close } = await open("picturesWait", { desk: { playing: true } });
  await page.evaluate(() => {
    const readers: HTMLVideoElement[] = [];
    const widths: number[] = [];
    let overlapping = false, seeks = 0;
    const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime")!;
    Object.defineProperty(HTMLVideoElement.prototype, "currentTime", {
      get: time.get, set(value) {
        if (this.seeking) overlapping = true;
        seeks++;
        time.set!.call(this, value);
      },
    });
    const create = document.createElement.bind(document);
    document.createElement = ((name: string) => {
      const node = create(name);
      if (node instanceof HTMLVideoElement) readers.push(node);
      return node;
    }) as typeof document.createElement;
    const encode = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      widths.push(this.width);
      return encode.apply(this, args);
    };
    Object.assign(window, { filmStats: () => ({
      readers: readers.length, live: readers.filter(video => video.hasAttribute("src")).length,
      overlapping, seeks, widths,
    }) });
  });
  const stats = () => page.evaluate(() => (window as unknown as { filmStats: () => {
    readers: number; live: number; overlapping: boolean; seeks: number; widths: number[];
  } }).filmStats());
  await change({ desk: { zoom: .5 }, timeMs: 6800 });
  assert.equal((await stats()).readers, 0);
  await change({ desk: { playing: false } });
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>(".tr-film i")].every(node => node.style.backgroundImage));
  const read = await stats();
  assert.equal(read.readers, 1);
  assert.equal(read.overlapping, false);
  assert.ok(read.seeks > 1 && read.widths.every(w => w === 96));
  assert.ok(await page.evaluate(() => performance.getEntriesByType("resource").some(e => e.name.includes("/coffee-comic/small.mp4"))));
  await change({ desk: { playing: true } });
  assert.equal((await stats()).live, 0);
  await change({ desk: { zoom: .7, playing: false } });
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>(".tr-film i")].every(node => node.style.backgroundImage));
  assert.equal((await stats()).live, 1);
  // Switching layouts unmounts the first timeline while its reader is live.
  await page.setViewport({ width: 390, height: 844 });
  await land(page);
  const after = await stats();
  assert.equal(after.readers - after.live, 2);
  await close();
});
check("narrow captions, visible red line, band picking and loss of pointer capture", async () => {
  const { page, calls, close, now } = await open("chosenCaption", { timeMs: 2200 });
  assert.equal(await count(page, ".tr-short"), 1);
  const layers = await page.evaluate(() => {
    const z = (q: string) => getComputedStyle(document.querySelector(q)!);
    return [+z(".tr-line").zIndex, +z("[data-picked]").zIndex, parseFloat(z(".tr-text").webkitTextStrokeWidth)];
  });
  assert.ok(layers[0] > layers[1] && layers[2] === 0);
  const grip = await at(page, edge());
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + 30, grip.y);
  await page.$eval(".tr-scroll", node => node.releasePointerCapture(1));
  await page.mouse.move(grip.x + 31, grip.y);
  await page.mouse.up();
  assert.equal((await calls("drag.cancel")).length, 1);
  assert.equal((await now()).model.rows.captions.cards[1].endMs, 2365);
  await close();
  const long = await open("tenMinutes", { size: [360, 640] });
  const point = await at(long.page, "[data-track=captions] [data-band]", .25);
  await long.page.mouse.click(point.x, point.y);
  assert.ok((await long.now()).model.view.zoom > 0);
  assert.equal((await long.now()).model.selection?.row, "captions");
  await long.close();
});

async function holdEdge(page: Page, dx: number) {
  const { x, y } = await at(page, edge());
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y);
  await land(page);
  assert.equal(await count(page, ".tr-guide"), 1);
}

for (const cause of ["undo deletion", "shorter list", "blur"] as const) {
  check(`regression: cancel on ${cause} with a caption held`, async () => {
    const { page, calls, change, close } = await open("normal", { desk: { snap: false, name: "ทดสอบลบ" } });
    if (cause === "undo deletion") {
      await page.click(caption(1));
      await page.click("#delete-caption");
      assert.equal(await count(page, caption(1)), 0);
    }
    await page.click(caption(9));
    await holdEdge(page, -45);
    if (cause === "undo deletion") {
      await page.keyboard.down("Control");
      await page.keyboard.press("z");
      await page.keyboard.up("Control");
      assert.equal((await calls("history.undo.run")).length, 1);
    } else if (cause === "shorter list") {
      const captions = openTimeline("normal").now().model.words.captions.slice(0, 5);
      await change({ clip: { captions, captionIds: captions.map((_, i) => "caption-" + i) } });
    } else await page.evaluate(() => { window.dispatchEvent(new Event("blur")); });
    await land(page);
    await page.mouse.up();
    assert.equal((await calls("drag.start")).length, 1);
    assert.equal((await calls("drag.cancel")).length, 1);
    assert.deepEqual(await calls("drag.change"), []);
    assert.deepEqual(await calls("drag.commit"), []);
    assert.equal(await count(page, ".tr-row"), 5);
    await close();
  });
}

check("regression: down twice then right moves the selected caption", async () => {
  const { page, close, now, change } = await open("normal");
  const original = openTimeline("normal").now().model.words.captions;
  const captions = original.map(c => ({ ...c }));
  captions[4].startMs += 300;
  await change({ clip: { captions } });
  await page.focus(caption(1));
  for (const key of ["ArrowDown", "ArrowDown", "ArrowRight"] as const) await page.keyboard.press(key);
  const { model } = await now();
  assert.equal(model.selection?.id, "caption-3");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-card-id")), "caption-3");
  assert.equal(model.rows.captions.cards[3].startMs, 3300);
  assert.equal(model.rows.captions.cards[3].endMs, 6400);
  await change({ desk: { zoom: 1 }, timeMs: 3250 });
  assert.equal(await count(page, caption(4)), 0);
  await page.focus(caption(3));
  await page.keyboard.press("ArrowDown");
  await land(page);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-card-id")), "caption-4");
  await close();
});

for (const vertical of [true, false]) {
  check(`regression: ${vertical ? "vertical" : "horizontal"} pinch zoom`, async () => {
    const { page, now, close } = await open("normal", { size: [390, 844], timeMs: 4400, desk: { zoom: .5 } });
    await page.setViewport({ width: 390, height: 844, hasTouch: true });
    await land(page);
    const client = await page.createCDPSession();
    const fingers = (radius: number) => [-1, 1].map((side, id) => ({
      id, x: 195 + (vertical ? 0 : side * radius), y: 86 + (vertical ? side * radius : 0),
    }));
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(26) });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(64) });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await land(page);
    assert.ok((await now()).model.view.zoom > .7);
    await close();
  });
}

check("regression: first video cell is decoded after seeking, with visible pixels", async () => {
  const { page, change, close } = await open("normal", { desk: { playing: true } });
  await page.evaluate(() => {
    const create = document.createElement.bind(document);
    document.createElement = ((name: string) => {
      const node = create(name);
      if (node instanceof HTMLVideoElement) {
        node.addEventListener("seeked", () => {
          document.body.dataset.firstSeek ??= String(node.currentTime);
        });
      }
      return node;
    }) as typeof document.createElement;
  });
  await change({ desk: { playing: false } });
  const tile = picture(1) + " .tr-film i";
  await page.waitForFunction(q => document.querySelector<HTMLElement>(q)?.style.backgroundImage, {}, tile);
  const brightness = await page.$eval(tile, async node => {
    const image = new Image();
    image.src = getComputedStyle(node).backgroundImage.slice(5, -2);
    await image.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0, 16, 16);
    const pixels = ctx.getImageData(0, 0, 16, 16).data;
    return pixels.reduce((total, n, i) => total + (i % 4 === 3 ? 0 : n), 0) / (16 * 16 * 3);
  });
  const first = await page.evaluate(() => Number(document.body.dataset.firstSeek));
  console.log("First frame mean RGB", brightness.toFixed(1), "first seek", first);
  assert.ok(brightness > 10 && first > 0 && first < .01);
  await close();
});

check("regression: Thai tone and vowel stacks fit in the card line box", async () => {
  const { page, close } = await open("normal");
  const result = await page.$eval(caption(3) + " .tr-text", node => {
    const style = getComputedStyle(node);
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
    const metrics = ctx.measureText("กิ่ กี้ กึ๊ กื๋ ปิ่ ปี้ ปึ๊ ปื๋ ฐุ ญู กุ้ ปู่ น้ำ ผู้ ที่");
    return { line: node.getBoundingClientRect().height, ink: metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent };
  });
  console.log("Thai line and ink heights (px)", result);
  assert.ok(result.line > result.ink);
  await close();
});

check("regression: free a touching caption edge, keep time edits within the voice", async () => {
  const { page, now, change, close } = await open("normal", { clip: { tailHoldMs: 3000 } });
  await page.click(caption(4));
  await holdEdge(page, 5);
  assert.equal(await count(page, ".tr-guide[data-snap]"), 0);
  await page.mouse.up();
  assert.ok((await now()).model.rows.captions.cards[4].endMs > 6989);
  await change({ desk: { selection: { row: "captions", id: "caption-10" }, snap: false } });
  const right = (await box(page, caption(10))).right;
  await holdEdge(page, 60);
  assert.equal((await box(page, caption(10))).right, right);
  await page.mouse.up();
  assert.equal((await now()).model.rows.captions.cards[10].endMs, 18700);
  await close();
});

check("regression: clock movement during a drag does not page the timeline", async () => {
  const { page, change, close } = await open("normal", {
    timeMs: 4400, desk: { zoom: .7, snap: false, selection: { row: "captions", id: "caption-3" } },
  });
  const scroll = () => page.$eval(mayScroll, node => node.scrollLeft);
  await holdEdge(page, -50);
  const before = await scroll();
  await change({ timeMs: 18000 });
  assert.equal(await scroll(), before);
  await page.mouse.up();
  await change({ timeMs: 18500 });
  assert.ok(await scroll() > before);
  await close();
});

check("regression: a locked pair of short pictures explains its limit", async () => {
  const windows = openTimeline("normal").now().model.picture.windows.map(w => ({ ...w }));
  windows[0].endMs = windows[1].startMs = 900;
  windows[1].endMs = windows[2].startMs = 1800;
  const { page, now, close, calls } = await open("normal", {
    clip: { windows }, desk: { selection: { row: "pictures", id: "picture-0" } },
  });
  const handle = await page.$eval(edge(), node => [node.getAttribute("aria-disabled"), node.getAttribute("title")]);
  assert.equal(handle[0], "true");
  await page.click(edge());
  assert.ok(handle[1]);
  assert.equal((await now()).model.said?.words, handle[1]);
  await page.focus(edge());
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await calls("drag.start"), []);
  assert.equal((await calls("say")).length, 2);
  await close();
});

check("regression: picture drag keeps existing film cells while replacements decode", async () => {
  const { page, change, calls, close } = await open("chosenPicture", { desk: { snap: false } });
  const selector = picture(1) + " .tr-film i";
  await page.waitForFunction(q => [...document.querySelectorAll<HTMLElement>(q)].every(cell => cell.style.backgroundImage), {}, selector);
  await page.$$eval(selector, cells => {
    for (const cell of cells) {
      new MutationObserver(() => {
        if (!(cell as HTMLElement).style.backgroundImage) document.body.dataset.blank = "yes";
      }).observe(cell, { attributes: true, attributeFilter: ["style"] });
    }
  });
  await holdEdge(page, -45);
  assert.equal(await page.evaluate(() => document.body.dataset.blank), undefined);
  const windows = openTimeline("normal").now().model.picture.windows.slice(0, 1);
  await change({ clip: { windows } });
  await page.mouse.up();
  assert.equal((await calls("drag.cancel")).length, 1);
  assert.deepEqual(await calls("drag.change"), []);
  await close();
});
check("rewinding from the last picture returns playback to the film", async () => {
  const { studio, visit, act, until } = await openTimelineStudio({ whole: true });
  const clip = await studio.clip({ lines: ["หนึ่ง", "สอง", "สาม"], durationMs: 6_000 });
  const { page, close } = await visit(clip, { size: [1280, 720] });
  await page.$eval(".te-stage-video", el => { (el as HTMLVideoElement).src = "/create/unboxing/small.mp4"; });
  await until(page, () => window.clip.player.videoRef.current!.readyState >= 2);
  await act(page, m => { m.picture.setTailHoldMs(3_000); m.view.setZoom(0); });
  const results = [];
  for (const action of ["keys", "ruler", "drag", "opening"]) {
    await act(page, m => { m.transport.pause(); m.transport.seek(5_850); });
    await act(page, m => m.transport.toggle());
    await until(page, () => window.model.transport.clock.now() > 6_350 && window.clip.player.videoRef.current!.ended);
    if (action === "keys") {
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
    } else if (action === "opening") {
      await act(page, m => m.transport.opening.run());
    } else {
      const { x, y, width } = await box(page, mayScroll);
      if (action === "drag") {
        await page.mouse.move((await box(page, ".tr-line")).left, y + 10);
        await page.mouse.down();
        await page.mouse.move(x + width / 2, y + 10, { steps: 4 });
        await page.mouse.up();
      } else await page.mouse.click(x + width / 2, y + 10);
    }
    await until(page, () => !window.clip.player.videoRef.current!.seeking);
    const sample = await page.evaluate(async () => {
      const video = window.clip.player.videoRef.current!;
      const from = video.currentTime;
      await new Promise(resolve => setTimeout(resolve, 350));
      return { from, to: video.currentTime, paused: video.paused, clock: window.model.transport.clock.now() };
    });
    if (sample.paused || sample.to < sample.from + .1 || sample.to > (action === "opening" ? 1.5 : 6)
      || Math.abs(sample.clock - sample.to * 1000) > 250) results.push({ action, ...sample });
    if (action === "opening") {
      await until(page, () => !window.model.transport.opening.playing);
      assert.ok(await act(page, m => !m.transport.playing && m.transport.clock.now() > 6_300));
    }
  }
  assert.deepEqual(results, []);
  await close();
});
await finish();
