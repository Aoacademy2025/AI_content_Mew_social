/**
 * The timing strip and the marks of an AI agent's changes (`timing-strip.tsx`, `ai-changes.tsx`) inside the edit page, in
 * a real browser: joints with the mouse and the arrow keys, the limits of the editor, and the way back with each answer the
 * server can give. The picker and the tools are stand-ins of this file.
 *
 * CLIP_SHOTS=<dir>, CLIP_ONLY=<words>: see `clip-browser-harness.mts`.
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import {
  CLIP_SIZES, PATIENCE_MS, land, measure, openHarness, shoot, type OpenClip, type OpenOptions,
} from "./clip-browser-harness.mts";
import type { ClipSampleName } from "./fixtures/clip-session";

const PHONE = [390, 844] as const;

const view = String.raw`
import { useEffect, useRef, useState } from "react";
import { moveBrollBoundary } from "./src/lib/broll-timeline-boundary";
import { AiChanges, AiTag, agentRows } from "./src/components/clip/ai-changes";
import { ClipFileStatus as FileStatus } from "./src/components/clip/clip-file-status";
import { ClipName as Name } from "./src/components/clip/clip-name";
import { ClipPlayer } from "./src/components/clip/clip-player";
import { EditPage } from "./src/components/clip/edit-page";
import { TimingStrip } from "./src/components/clip/timing-strip";

history.replaceState(null, "", "/clip/sample-clip/edit");
window.__moves = [];

/** Longer than the little film of the samples: the page winds a clock, and the player keeps the film to itself. */
const clockFilm = (seconds) => Object.assign(new EventTarget(), { readyState: 4, paused: true, duration: seconds, currentTime: 0, play: async () => {}, pause: () => {} });
const Player = (props) => {
  const { session } = props;
  const { player } = session;
  const long = session.durationMs > 60_000;
  const [film] = useState(() => long ? clockFilm(session.durationMs / 1000) : null);
  const own = useRef(null);
  useEffect(() => { if (film) player.videoRef.current = film; });
  return <ClipPlayer {...props} session={long ? { ...session, player: { ...player, videoRef: own } } : session} />;
};
const none = { now: () => "พอดี", Panel: () => null };
const parts = { Player, Name, FileStatus, OfferStrip: () => null, PicturePicker: () => null, subtitle: none, headline: none, logo: none, music: none, TimingStrip, AiChanges, AiTag, agentRows };

const View = ({ session, file, history, phone, change }) => {
  // What the editor does with a moved joint, as far as this page can see it.
  const mine = {
    ...history,
    edits: {
      ...history.edits,
      moveJoint: (left, ms) => {
        window.__moves.push([left, ms]);
        const moved = moveBrollBoundary(session.windows, left, ms);
        if (!moved) return null;
        change({ session: { windows: session.windows.map((one) => ({ ...one, ...moved.changes.find((part) => part.index === one.index) })) } });
        return moved.boundaryMs;
      },
    },
  };
  return <EditPage session={session} file={file} history={mine} surface={phone ? "edit_mobile" : "edit_desktop"} startMs={null} parts={parts} />;
};`;

const NO_NET = { "@/components/subtitle-fonts": "export const SubtitleFonts = () => null;" };
const harness = await openHarness({ frame: true, view, stubs: NO_NET });
const { check } = harness;

async function open(sample: ClipSampleName, options: OpenOptions = {}) {
  const clip = await harness.open(sample, options);
  // On a phone this page lies over the menu: its first screen is the whole window.
  await clip.page.evaluate(() => {
    const { room } = window.__look;
    window.__look.room = () => getComputedStyle(document.querySelector("[data-clip-page]")!).position === "fixed" ? { top: 0, floor: window.innerHeight } : room();
  });
  return clip;
}
const state = (name: string, sample: ClipSampleName, run: (clip: OpenClip) => Promise<void>, options: OpenOptions = {}) =>
  check(name, async () => {
    const clip = await open(sample, options);
    await run(clip);
    await clip.close();
  });

// ── Helpers ────────────────────────────────────────────────────────────────

const JOINT = ".tm-joint";
const joint = (number: number) => `.tm-joint[aria-label="รอยต่อระหว่างภาพที่ ${number} กับ ${number + 1}"]`;
const moves = (page: Page) => page.evaluate(() => (window as unknown as { __moves: [number, number][] }).__moves);
const count = (page: Page, selector: string) => page.$$eval(selector, (all) => all.length);
const words = (page: Page, selector: string) => page.$eval(selector, (node) => (node as HTMLElement).innerText.replace(/\s+/g, " ").trim());
const attr = (page: Page, selector: string, name: string) => page.$eval(selector, (node, wanted) => node.getAttribute(wanted), name);
/** The words of the black tag. Empty when there is none. */
const tag = (page: Page) => page.evaluate(() => (document.querySelector<HTMLElement>(".tm-tag:not([hidden])")?.innerText ?? "").trim());
const openStrip = async (page: Page) => { await page.click("[aria-controls=ed-timing]"); await land(page); };
/** Where a joint stands, and how many milliseconds one pixel of the strip is. */
const place = (page: Page, selector: string, durationMs: number) => page.evaluate((what, duration) => {
  const box = document.querySelector(what)!.getBoundingClientRect();
  const ruler = document.querySelector(".tm-ruler")!.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2, msPerPx: duration / ruler.width, from: ruler.left };
}, selector, durationMs);
/** Takes a joint and pulls it so many pixels. The finger stays down. */
async function pull(page: Page, selector: string, dx: number) {
  const at = await place(page, selector, 1);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + dx / 2, at.y, { steps: 3 });
  await page.mouse.move(at.x + dx, at.y + 30, { steps: 3 });
  await land(page);
}
const clockOf = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1_000) % 60).padStart(2, "0")}`;
const span = (startMs: number, endMs: number) => `${clockOf(startMs)} ถึง ${clockOf(endMs)}`;

/**
 * Lines behind the edge of a list: the harness takes what is painted in their place for their words.
 * Their contrast is read where they stand free.
 */
const markAway = (page: Page) => page.evaluate(() => {
  for (const part of document.querySelectorAll("[data-away]")) part.removeAttribute("data-away");
  for (const box of document.querySelectorAll(".ed-col, .ed-sheet")) {
    const { top, bottom } = box.getBoundingClientRect();
    for (const part of box.querySelectorAll("[data-row]")) {
      const stands = part.getBoundingClientRect();
      if (stands.top < top - 1 || stands.bottom > bottom + 1) part.setAttribute("data-away", "");
    }
  }
});
/** Nothing is wrong at any of the four sizes, and a picture of each. */
async function sizes(page: Page, name: string, only: readonly (readonly [number, number])[] = CLIP_SIZES) {
  const away = await page.addStyleTag({ content: ".ed-more { display: none !important } .ed-row[data-cut] { opacity: 1 !important; pointer-events: auto !important }" });
  for (const [width, height] of only) {
    await page.setViewport({ width, height });
    await land(page);
    await shoot(page, name);
    await markAway(page);
    assert.deepEqual(await measure(page, { main: true, skip: ".cl-layers, [data-away]", mayScroll: ".tm-scroll" }), {}, `${name} at ${width}x${height}`);
  }
  await away.evaluate((node) => (node as Element).remove());
}

// ── The strip ──────────────────────────────────────────────────────────────

state("the strip opens from its button: a picture for each window, a joint between two", "ready", async ({ page, now }) => {
  const { session } = await now();
  assert.equal(await count(page, ".tm"), 0, "closed at first");
  await openStrip(page);
  assert.equal(await words(page, ".tm p"), "ลากรอยต่อ เพื่อให้ภาพเปลี่ยนเร็วขึ้นหรือช้าลง");
  assert.equal(await count(page, ".tm-piece"), session.windows.length);
  assert.equal(await count(page, JOINT), session.windows.length - 1);
  for (const [place_, one] of session.windows.slice(1).entries()) {
    assert.equal(await attr(page, joint(place_ + 1), "role"), "slider");
    assert.equal(await attr(page, joint(place_ + 1), "aria-valuetext"), span(one.startMs, one.endMs));
    assert.equal(await attr(page, joint(place_ + 1), "aria-valuenow"), String(Math.round(one.startMs / 100) / 10));
  }
  // Every picture is shown, more than once side by side where its piece is wide.
  const pieces = await page.$$eval(".tm-piece", (all) => all.map((piece) => ({
    wide: piece.getBoundingClientRect().width, tiles: piece.querySelectorAll("img, video").length,
  })));
  assert.ok(pieces.every((piece) => piece.tiles >= 1), JSON.stringify(pieces));
  assert.ok(pieces.some((piece) => piece.tiles > 1), JSON.stringify(pieces));
  // The pieces stand where their times are.
  const stands = await page.$$eval(".tm-piece", (all) => {
    const ruler = document.querySelector(".tm-ruler")!.getBoundingClientRect();
    return all.map((piece) => (piece.getBoundingClientRect().left - ruler.left) / ruler.width);
  });
  for (const [index, one] of session.windows.entries()) assert.ok(Math.abs(stands[index] - one.startMs / session.durationMs) < .01, `piece ${index}`);
  await sizes(page, "timing", CLIP_SIZES.filter(([width]) => width > 760));
});

state("a phone has no strip", "ready", async ({ page }) => {
  assert.equal(await count(page, ".tm"), 0);
}, { size: PHONE });

state("pulled with the mouse: the tag says when, and the joint is moved once, when the finger lets go", "ready", async ({ page, now }) => {
  const { session } = await now();
  await openStrip(page);
  const before = session.windows[2];
  const { msPerPx } = await place(page, joint(2), session.durationMs);
  assert.equal(await tag(page), "");
  await pull(page, joint(2), 40);
  const wanted = before.startMs + 40 * msPerPx;
  assert.equal((await moves(page)).length, 0, "nothing is written while the finger is down");
  assert.equal(await tag(page), span(Math.round(wanted), before.endMs));
  assert.equal(await attr(page, joint(2), "aria-valuetext"), await tag(page), "what is announced is the tag");
  assert.equal(await page.$eval(".tm p", (node) => getComputedStyle(node).color), "rgba(0, 0, 0, 0)", "the sentence makes room for the tag");
  await shoot(page, "timing-held");
  await page.mouse.up();
  await land(page);
  const [[left, to], ...more] = await moves(page);
  assert.equal(more.length, 0, "once");
  assert.equal(left, session.windows[1].index);
  assert.ok(Math.abs(to - wanted) <= msPerPx, `moved to ${to}, wanted ${wanted}`);
  assert.equal((await now()).session.windows[2].startMs, to);
  assert.equal(await attr(page, joint(2), "aria-valuetext"), span(to, before.endMs));
  // The tag stays a moment and goes.
  assert.notEqual(await tag(page), "");
  await page.waitForFunction(() => !document.querySelector(".tm-tag:not([hidden])"), { timeout: PATIENCE_MS });
}, { moving: true });

state("a joint stops where the editor stops it: no picture gets shorter than a second", "ready", async ({ page, now }) => {
  const { session } = await now();
  await openStrip(page);
  const [first, second] = session.windows;
  await pull(page, joint(1), -2_000);
  await page.mouse.up();
  await land(page);
  assert.deepEqual((await moves(page)).at(-1), [first.index, first.startMs + 1_000]);
  await pull(page, joint(1), 2_000);
  await page.mouse.up();
  await land(page);
  assert.deepEqual((await moves(page)).at(-1), [first.index, second.endMs - 1_000]);
});

state("a press that does not move, and one that the browser takes away, change nothing", "ready", async ({ page }) => {
  await openStrip(page);
  await page.click(joint(2));
  await pull(page, joint(2), 30);
  await page.$eval(joint(2), (node) => node.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 })));
  await page.mouse.up();
  await land(page);
  assert.deepEqual(await moves(page), []);
  assert.equal(await tag(page), "");
});

state("arrow keys move a joint a tenth of a second, and the tag is what is announced", "ready", async ({ page, now }) => {
  const { session } = await now();
  await openStrip(page);
  const at = session.windows[2].startMs;
  await page.focus(joint(2));
  await page.keyboard.press("ArrowRight");
  await land(page);
  assert.deepEqual(await moves(page), [[session.windows[1].index, at + 100]]);
  assert.equal(await tag(page), span(at + 100, session.windows[2].endMs));
  assert.equal(await attr(page, joint(2), "aria-valuetext"), await tag(page));
  assert.equal(await attr(page, joint(2), "aria-valuenow"), String(Math.round((at + 100) / 100) / 10));
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "รอยต่อระหว่างภาพที่ 2 กับ 3", "the focus stays");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await land(page);
  assert.deepEqual((await moves(page)).map(([, to]) => to), [at + 100, at, at - 100, at]);
  await page.waitForFunction(() => !document.querySelector(".tm-tag:not([hidden])"), { timeout: PATIENCE_MS });
});

state("at its limit an arrow key writes nothing", "ready", async ({ page }) => {
  await openStrip(page);
  await pull(page, joint(1), -2_000);
  await page.mouse.up();
  await land(page);
  await page.focus(joint(1));
  await page.keyboard.press("ArrowLeft");
  await land(page);
  assert.equal((await moves(page)).length, 1);
});

state("the presenter's stretches have no picture, and joints stand only where two pictures touch", "presenter", async ({ page, now, change }) => {
  const { session } = await now();
  await openStrip(page);
  assert.equal(await count(page, ".tm-piece"), 4);
  assert.equal(await count(page, JOINT), 3);
  await change({ session: { windows: session.windows.filter((one) => one.index !== 2) } });
  assert.equal(await count(page, JOINT), 1, "no joint across the gap");
});

state("a clip without pictures of its own has no strip to pull, and no button that opens nothing", "ownUpload", async ({ page }) => {
  assert.equal(await count(page, "[aria-controls=ed-timing]"), 0);
  assert.equal(await count(page, ".tm, .tm-piece, .tm-joint"), 0);
});

state("a clip of a few seconds says tenths", "ready", async ({ page, now, change }) => {
  const { session } = await now();
  await openStrip(page);
  await change({ session: { durationMs: 9_000, windows: session.windows.slice(0, 3).map((one, place_) => ({ ...one, startMs: place_ * 3_000, endMs: place_ * 3_000 + 3_000 })) } });
  assert.equal(await attr(page, joint(1), "aria-valuetext"), "0:03.0 ถึง 0:06.0");
  await page.focus(joint(1));
  await page.keyboard.press("ArrowRight");
  await land(page);
  assert.equal(await tag(page), "0:03.1 ถึง 0:06.0");
});

state("the red pointer and the outlined piece follow the clip", "ready", async ({ page, now }) => {
  const { session } = await now();
  await openStrip(page);
  await page.$eval('[data-row="3"] .ed-hit', (node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.click('[data-row="3"] .ed-hit');
  await land(page);
  const seen = await page.evaluate(() => {
    const ruler = document.querySelector(".tm-ruler")!.getBoundingClientRect();
    const pointer = document.querySelector(".tm-pointer")!.getBoundingClientRect();
    return {
      at: (pointer.left + pointer.width / 2 - ruler.left) / ruler.width,
      on: [...document.querySelectorAll(".tm-piece")].findIndex((piece) => piece.hasAttribute("data-on")),
      outlined: document.querySelectorAll(".tm-piece[data-on]").length,
    };
  });
  assert.equal(seen.on, 3);
  assert.equal(seen.outlined, 1);
  assert.ok(Math.abs(seen.at - session.rows[3].startMs / session.durationMs) < .01, `the pointer at ${seen.at}`);
});

state("ten minutes of pictures: every joint keeps its room, and the present picture is in view", "tenMinutes", async ({ page }) => {
  await openStrip(page);
  const gaps = await page.$$eval(JOINT, (all) => all.slice(1).map((one, index) => one.getBoundingClientRect().left - all[index].getBoundingClientRect().left));
  assert.equal(gaps.length, 148);
  assert.ok(Math.min(...gaps) >= 43.5, `the closest joints are ${Math.min(...gaps)}px apart`);
  const inView = () => page.evaluate(() => {
    const box = document.querySelector(".tm-scroll")!.getBoundingClientRect();
    const piece = document.querySelector(".tm-piece[data-on]")!.getBoundingClientRect();
    return piece.left >= box.left - 1 && piece.right <= box.right + 1;
  });
  assert.ok(await inView(), "at the start");
  await page.focus(".ed-track");
  await page.keyboard.press("End");
  await land(page);
  assert.ok(await inView(), "at the end");
  await sizes(page, "timing-tenMinutes", [[1440, 900], [1366, 768]]);
});

// ── What an AI agent changed ───────────────────────────────────────────────

const LINK = ".ai-back";
const ASK = "dialog.ai-ask";
const SENTENCE = "ซับ ภาพ พาดหัว และเพลงที่ AI แก้จะกลับเป็นแบบก่อนหน้า ซับกับภาพที่คุณแก้เองในคลิปนี้ก็จะหายด้วย";
const tagged = (page: Page) => page.$$eval(".ai-tag", (all) => all.map((one) => `${one.closest<HTMLElement>("[data-row]")!.dataset.row}:${(one as HTMLElement).innerText.trim()}`));
const button = async (page: Page, label: string) => {
  for (const one of await page.$$(`${ASK} button`)) {
    if (await one.evaluate((node, wanted) => (node as HTMLElement).innerText.trim() === wanted, label)) return one;
  }
  throw new Error(`no button "${label}"`);
};
const goBack = async (page: Page) => {
  await page.click(LINK);
  await page.waitForSelector(`${ASK}[open]`);
  await (await button(page, "กลับไปแบบเดิม")).click();
  await page.waitForFunction(() => !document.querySelector("dialog[open]"), { timeout: PATIENCE_MS });
};
const said = (page: Page) => page.evaluate(() => document.querySelector<HTMLElement>(".ai [role=status]")?.innerText.replace(/\s+/g, " ").trim() ?? "");
const hears = (page: Page, what: string) => page.waitForFunction(
  (wanted) => document.querySelector<HTMLElement>(".ai [role=status]")?.innerText.replace(/\s+/g, " ").includes(wanted), { timeout: PATIENCE_MS }, what,
);
const deletes = (clip: OpenClip) => clip.requests.filter((request) => request.method === "DELETE");
/** The route of "กลับไปก่อน AI แก้", answering what the check says at this moment. */
const route = () => {
  const next: { answer: { status: number; body: unknown } | "cut" | "never" } = { answer: { status: 200, body: { ok: true, revision: 4 } } };
  return { next, options: { netErrors: true, answer: ({ method }: { method: string }) => method === "DELETE" ? next.answer : null } satisfies OpenOptions };
};

state("the rows an agent changed carry the tag, and the strip counts them", "agentChangedRows", async (clip) => {
  const { page, calls } = clip;
  assert.equal(await words(page, ".ai b"), "AI แก้คลิปนี้ไว้ 2 ประโยค");
  assert.equal(await words(page, LINK), "กลับไปก่อน AI แก้");
  assert.deepEqual(await tagged(page), ["1:AI แก้", "4:AI แก้"]);
  assert.equal(deletes(clip).length, 0);
  assert.equal((await calls("reload")).length, 0);
  await sizes(page, "agentChangedRows");
});

state("only the headline, music and look: no number and no tags", "agentChangedOther", async ({ page }) => {
  assert.equal(await words(page, ".ai b"), "AI แก้คลิปนี้ไว้");
  assert.equal(await count(page, ".ai-tag"), 0);
  await sizes(page, "agentChangedOther");
});

state("nothing of an agent: no strip and no tag", "ready", async ({ page }) => {
  assert.equal(await count(page, ".ai, .ai-tag"), 0);
});

{
  const server = route();
  state("the way back asks first, and saying no sends nothing", "agentChangedRows", async (clip) => {
    const { page } = clip;
    await page.click(LINK);
    await page.waitForSelector(`${ASK}[open]`);
    assert.equal(await words(page, `${ASK} h2`), SENTENCE);
    assert.deepEqual(await page.$$eval(`${ASK} button`, (all) => all.map((one) => (one as HTMLElement).innerText.trim())), ["กลับไปแบบเดิม", "ไม่กลับ"]);
    assert.equal(deletes(clip).length, 0, "asked before anything is sent");
    await sizes(page, "agentAsks");
    await (await button(page, "ไม่กลับ")).click();
    await land(page);
    assert.equal(await count(page, "dialog[open]"), 0);
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).innerText.trim()), "กลับไปก่อน AI แก้", "the focus goes back");
    await page.click(LINK);
    await page.waitForSelector(`${ASK}[open]`);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("dialog[open]"), { timeout: PATIENCE_MS });
    assert.equal(deletes(clip).length, 0);
  }, server.options);
}
{
  const server = route();
  state("agreed: one DELETE with the draft the page has seen, then the clip is read again", "agentChangedRows", async (clip) => {
    const { page, calls, now } = clip;
    const { session } = await now();
    await goBack(page);
    await page.waitForFunction(() => window.__calls.some(([name]) => name === "reload"), { timeout: PATIENCE_MS });
    assert.deepEqual(deletes(clip).map(({ path, body }) => [path, body]), [[`/api/editor-projects/${session.projectId}/pending-edit`, { expectedRevision: 3 }]]);
    assert.equal((await calls("reload")).length, 1);
    assert.equal(await said(page), "");
    // Until the clip was read again a second press has nothing to take back.
    assert.equal(await attr(page, LINK, "aria-disabled"), "true");
    await page.click(LINK);
    await land(page);
    assert.equal(await count(page, "dialog[open]"), 0);
  }, server.options);
}
{
  const server = route();
  state("while the answer is on its way, nothing is sent twice", "agentChangedRows", async (clip) => {
    const { page, calls } = clip;
    server.next.answer = "never";
    await goBack(page);
    await page.click(LINK);
    await land(page);
    assert.equal(await count(page, "dialog[open]"), 0);
    assert.equal(deletes(clip).length, 1);
    assert.equal((await calls("reload")).length, 0);
  }, server.options);
}
{
  const server = route();
  state("changed from somewhere else: said so, nothing taken away, and the next press takes the new draft", "agentChangedRows", async (clip) => {
    const { page, calls, change } = clip;
    server.next.answer = { status: 409, body: { error: "stale_revision" } };
    await goBack(page);
    await hears(page, "คลิปนี้ถูกแก้จากที่อื่น");
    assert.equal(await said(page), "คลิปนี้ถูกแก้จากที่อื่น โหลดอันล่าสุดให้แล้ว ดูแล้วกดอีกครั้ง");
    assert.equal((await calls("reload")).length, 1);
    assert.deepEqual(await tagged(page), ["1:AI แก้", "4:AI แก้"], "nothing is lost");
    await sizes(page, "agentChangedElsewhere");
    await change({ session: { draftRevision: 4 } });
    server.next.answer = { status: 200, body: { ok: true, revision: 5 } };
    await goBack(page);
    await page.waitForFunction(() => window.__calls.filter(([name]) => name === "reload").length === 2, { timeout: PATIENCE_MS });
    assert.deepEqual(deletes(clip).map(({ body }) => body), [{ expectedRevision: 3 }, { expectedRevision: 4 }]);
    assert.equal(await said(page), "", "the old sentence is gone");
  }, server.options);
}
for (const [name, answer, sentence] of [
  ["a file of the clip is being made", { status: 409, body: { error: "render_in_flight" } }, "รอให้เสร็จสักงานก่อน"],
  ["the server fails", { status: 500, body: { error: "internal_error" } }, "เชื่อมต่อไม่สำเร็จ กรุณาลองอีกครั้ง"],
  ["the net drops", "cut", "เชื่อมต่อไม่สำเร็จ กรุณาลองอีกครั้ง"],
] as const) {
  const server = route();
  state(`not done, ${name}: said so, and the way back can be pressed again`, "agentChangedRows", async (clip) => {
    const { page, calls } = clip;
    // What the page sends. A browser sends a request again by itself when the line drops, and the server counts those too.
    let sent = 0;
    page.on("request", (request) => { if (request.method() === "DELETE") sent += 1; });
    server.next.answer = answer;
    await goBack(page);
    await hears(page, sentence);
    assert.equal(await said(page), sentence);
    assert.equal((await calls("reload")).length, 0, "the clip was not changed");
    assert.equal(await attr(page, LINK, "aria-disabled"), null);
    await goBack(page);
    await land(page);
    assert.equal(sent, 2);
  }, server.options);
}

await harness.finish();
