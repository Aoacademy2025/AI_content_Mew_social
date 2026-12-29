/**
 * The edit page (`src/components/clip/edit-page.tsx`) in a real browser: every state of the sample clips on computer and
 * phone, typing with the keyboard of a phone up, rows, time, tools, pictures, timing, undo, leaving, and how fast it
 * answers with 150 rows. The states are drawn with the real parts of the page; elsewhere the picker, the tools, the
 * strip and the marks are stand-ins of this file, which note what they are given.
 *
 * CLIP_SHOTS=<dir>, CLIP_ONLY=<words>: see `clip-browser-harness.mts`.
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import {
  CLIP_SIZES, PATIENCE_MS, contrast, everySize, firstScreen, focusOrder, land, lettering, openHarness, shoot, sidewaysScroll, targets,
  type OpenClip, type OpenOptions,
} from "./clip-browser-harness.mts";
import { PRODUCTION, answersInTime, inView, overTheMenu, places, present, seen, whole, withoutMore, wrong } from "./clip-edit-measures.mts";
import { CLIP_SAMPLES, samplesOf, type ClipSampleName } from "./fixtures/clip-session";

const PC = [1440, 900] as const;
const PHONE = [390, 844] as const;
const LOW_PHONE = [390, 664] as const;

const view = String.raw`
import { useEffect, useRef, useState } from "react";
import { ClipFileStatus as FileStatus } from "./src/components/clip/clip-file-status";
import { ClipName as Name } from "./src/components/clip/clip-name";
import { ClipPlayer } from "./src/components/clip/clip-player";
import { EditPage } from "./src/components/clip/edit-page";
import { useGivePictures } from "./src/components/clip/use-row-picture";

history.replaceState(null, "", "/clip/sample-clip/edit");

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
const OfferStrip = () => <p data-offer="">ใช้ฟรีได้อีก 3 วัน <a className="pk-lk" href="/pricing">ดูแพ็กเกจ</a></p>;
let giveTo = () => false;
const PicturePicker = ({ row, window: shown, onClose }) => (
  <div data-picker={shown.index}>
    <div style={{ display: "flex", gap: 14 }}>
      {["coffee-comic", "doodle", "rainy", "unboxing"].map((name) => <button key={name} type="button" aria-label={"ภาพ " + name} style={{ width: 72, height: 128, background: "var(--pk-ink)" }} onClick={() => giveTo(shown.index, { kind: "stock", src: name, keyword: "กาแฟ", clipDuration: 5 })} />)}
    </div>
    <input aria-label="ค้นหาภาพ" style={{ height: 48, border: "3px solid var(--pk-ink)" }} />
    <button type="button" className="pk-lk" style={{ minWidth: 44 }} onClick={onClose}>ปิด</button>
  </div>
);
const tool = (now, Panel) => ({ now, Panel });
const Choices = ({ words, pick }) => <div style={{ display: "grid", gap: 8 }}>{words.map((word, place) => <button key={word} type="button" style={{ minHeight: 48, border: "3px solid var(--pk-ink)" }} onClick={() => pick(place)}>{word}</button>)}</div>;
const subtitle = tool(({ look, madeLook }) => look.fontSizePx === madeLook.fontSizePx ? "แบบของคลิปนี้" : "ปกติ", ({ look, onChange }) => <Choices words={["ปกติ", "เน้นคำ", "ไม่มีกรอบ"]} pick={(place) => onChange({ fontSizePx: look.fontSizePx + place + 1 })} />);
const headline = tool(({ headline: now }) => now.enabled ? "แค่ช่วงแรก" : "ไม่ใส่", ({ headline: now, onChange }) => <div><textarea aria-label="พาดหัวบนคลิป" value={now.headline} style={{ display: "block", width: "100%", height: 64, border: "3px solid var(--pk-ink)", marginBottom: 8 }} onChange={(event) => onChange({ headline: event.target.value })} /><Choices words={["แค่ช่วงแรก", "ไม่ใส่พาดหัว"]} pick={(place) => onChange({ enabled: !place })} /></div>);
const logo = tool(({ logo: now }) => now ? "ด้านขวา" : "ยังไม่ใส่", ({ onChange }) => <Choices words={["ซ้าย", "ขวา"]} pick={() => onChange(null)} />);
const MANY = Array.from({ length: 20 }, (_, place) => "เพลงที่ " + (place + 1));
const music = tool(() => "พอดี", ({ onChange }) => <Choices words={["ไม่ใส่เพลง", "พอดี", ...MANY]} pick={() => onChange({ volume: .25 })} />);
const TimingStrip = ({ windows, onMove }) => (
  <div data-strip=""><p>ลากรอยต่อ เพื่อให้ภาพเปลี่ยนเร็วขึ้นหรือช้าลง</p>
    {windows.slice(0, 3).map((one) => <button key={one.index} type="button" data-joint={one.index} style={{ minWidth: 60, minHeight: 44 }} onClick={() => { window.__landed = onMove(one.index, one.endMs / 1000 + .5); }}>{one.index + 1}</button>)}</div>
);
const AiChanges = ({ rowCount, onWentBack, onChangedElsewhere }) => <p data-agent={rowCount}>AI แก้ {rowCount} ช่วง <button type="button" className="pk-lk" onClick={onWentBack}>กลับไปก่อน AI แก้</button> <button type="button" className="pk-lk" onClick={onChangedElsewhere}>ดูอีกครั้ง</button></p>;
const AiTag = () => <b data-tag="" style={{ fontSize: 16 }}>AI แก้</b>;
const agentRows = (changes, rows) => new Set(!changes ? [] : rows.filter((row) => changes.windows.includes(row.windowIndex) || changes.text.some((span) => span.startMs < row.endMs && row.startMs < span.endMs)).map((row) => row.index));
const parts = { Player, Name, FileStatus, OfferStrip, PicturePicker, subtitle, headline, logo, music, TimingStrip, AiChanges, AiTag, agentRows };

/** What the session and the history do with a change, as far as this page can see it. */
const View = ({ session, file, history, phone, props, change }) => {
  // The edits of the clip are always those of now, also for a picker that is closed.
  const given = useRef(props);
  given.current = props;
  const past = useRef([]);
  const words = (rows, index, text) => {
    const next = rows.map((row) => row.index === index ? { ...row, text } : row);
    const captions = next.map(({ startMs, endMs, text }) => ({ startMs, endMs, text }));
    change({ session: { rows: next, shown: { captions, overrides: {} }, save: session.offline ? "unsaved" : "saving" }, history: { canUndo: past.current.length > 0 } });
  };
  const mine = {
    ...history,
    undo: () => { history.undo(); const [index, text] = past.current.pop(); words(session.rows, index, text); },
    edits: {
      ...history.edits,
      // The clip keeps no space at the end of a card.
      setRowText: (index, text) => { history.edits.setRowText(index, text); past.current.push([index, session.rows[index].text]); words(session.rows, index, text.trim()); },
      setPicture: (index, choice) => history.edits.setPicture(index, choice) && !given.current.noPictures,
      setLook: (patch) => { history.edits.setLook(patch); session.setLook(patch); },
      setHeadline: (patch) => { history.edits.setHeadline(patch); session.setHeadline(patch); },
      moveJoint: (index, seconds) => { history.edits.moveJoint(index, seconds); return seconds * 1000; },
    },
  };
  giveTo = mine.edits.setPicture;
  useGivePictures({ ...session, setPicture: mine.edits.setPicture });
  return <EditPage session={{ ...session, saveNow: async () => { await session.saveNow(); return !props.unsaved; } }} file={file} history={mine} surface={phone ? "edit_mobile" : "edit_desktop"} startMs={props.startMs ?? null} parts={parts} />;
};`;

// The faces of the subtitles are Google's and are fetched by the browser: no net in this check.
const NO_NET = { "@/components/subtitle-fonts": "export const SubtitleFonts = () => null;" };
const [harness, real] = await Promise.all([
  openHarness({ frame: true, view, stubs: NO_NET }),
  openHarness({
    frame: true, stubs: NO_NET,
    view: view.replace(/^const parts = .*$/m, "const parts = { ...PARTS, Player };").replace("import { EditPage }", 'import { PARTS } from "./src/components/clip/edit-clip";\nimport { EditPage }'),
  }),
]);
const { check } = harness;
/** The words over the film are the clip's own. */
const skip = ".cl-layers";
async function open(sample: ClipSampleName, options: OpenOptions = {}, within = harness) {
  const clip = await within.open(sample, options);
  await overTheMenu(clip.page);
  return clip;
}

// ── Helpers ────────────────────────────────────────────────────────────────

/** Winds the list to the line first, as a finger does: on a phone a line is there only when it is whole. */
async function hit(page: Page, row: number) {
  const line = `[data-row="${row}"] .ed-hit`;
  await page.$eval(line, (node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await land(page);
  await page.click(line);
  await land(page);
}
/** Ignore line breaks and display-only Thai break hints, including the joiner in "30 วินาที". */
const tight = (text: string) => text.replace(/[\s\u200b\u2060]+/g, "");
const press = async (page: Page, selector: string) => { await page.click(selector); await land(page); };
const focused = (page: Page) => page.evaluate(() => document.activeElement?.outerHTML.slice(0, 90) ?? "");
const filmAt = (page: Page) => page.$eval(".cl-film video", (video) => (video as HTMLVideoElement).currentTime);
const until = (page: Page, what: () => boolean) => page.waitForFunction(what, { timeout: PATIENCE_MS });
const went = (page: Page) => page.evaluate(() => location.pathname + location.search);
/** The keyboard of a phone: the page keeps its height, the part that is seen does not. */
const keyboard = (page: Page, height: number, offsetTop = 0) => page.evaluate((rest, top) => {
  const seen = window.visualViewport!;
  Object.defineProperty(seen, "height", { configurable: true, value: rest });
  Object.defineProperty(seen, "offsetTop", { configurable: true, value: top });
  seen.dispatchEvent(new Event("resize"));
}, height, offsetTop);
const pressable = (page: Page) => withoutMore(page, () => targets(page, skip));
/** While the clip is opened, and while its file or its pictures are being made, there is nothing to press for the file. */
const hasMain = (name: string) => !(name in CLIP_SAMPLES) || !["none", "making", "pictures"].includes(CLIP_SAMPLES[name as ClipSampleName]().file.state);
/** Colours and the order of the keyboard are the same in the two sizes of a computer, and in those of a phone: looked at in one each. */
const look = async (page: Page, main: boolean, height: number) =>
  height === PC[1] || height === LOW_PHONE[1] ? whole(page, { main, skip }) : wrong(await withoutMore(page, () => places(page, { main, skip })));
async function sizes(page: Page, name: string, every: boolean) {
  const main = hasMain(name);
  for (const [width, height] of [...CLIP_SIZES, [360, 640]] as const) {
    await page.setViewport({ width, height });
    await shoot(page, name);
    assert.deepEqual(await look(page, main, every ? height : 0), {}, `${name} at ${width}x${height}`);
  }
}
/** The sizes between and around the four of the harness. No pictures of them. */
async function otherSizes(page: Page, name: string) {
  for (const [width, height] of [[1280, 600], [1024, 768], [820, 1180], [1920, 1080], [360, 640]] as const) {
    await page.setViewport({ width, height });
    await land(page);
    assert.deepEqual(wrong(await withoutMore(page, () => places(page, { main: true, skip }))), {}, `${name} at ${width}x${height}`);
  }
}
/** Opens the state, does something, looks at all of it, and fails on every error of the browser. */
const state = (name: string, sample: ClipSampleName, does: (clip: OpenClip) => Promise<void>, options: OpenOptions = {}, within = harness) =>
  check(name, async () => { const clip = await open(sample, options, within); await does(clip); await clip.close(); });

// ── Every state ────────────────────────────────────────────────────────────

const LEAVES: ClipSampleName[] = ["onlyTheFile", "gone", "goneOwnUpload", "notFound", "couldNotLoad"];
/** States that change the page itself are measured whole. In the others only the words of the file's part differ. */
const WHOLE: ClipSampleName[] = [
  "ready", "started", "startedWithAllLinks", "notInPlan", "emptyRow", "loadingWithRows", "offline", "newerSubtitlesHere", "subtitleNote", "planRunsOut",
  "agentChangedRows", "puttingPicturesIn", "presenter", "ownUpload", "longName", "noWordsInRow",
];
const FAST: ClipSampleName[] = ["tenMinutes"];
for (const [name] of samplesOf("edit")) {
  if (LEAVES.includes(name) || FAST.includes(name)) continue;
  if (name === "loading") {
    state("state loading", name, async ({ page }) => {
      await everySize(page, name, { main: false });
      assert.equal(await page.$eval("[data-clip-page] [role=status]", (node) => node.textContent), "กำลังเปิดคลิป");
    });
  } else {
    state(`state ${name}`, name, async ({ page }) => {
      await sizes(page, name, WHOLE.includes(name));
      if (["ready", "offline"].includes(name)) await otherSizes(page, name);
    }, {}, real);
  }
}
for (const name of LEAVES) {
  state(`state ${name} leads to the clip's page`, name, async ({ page }) => {
    await until(page, () => location.pathname !== "/clip/sample-clip/edit");
    assert.equal(await went(page), "/clip/sample-clip");
  });
}

state("a long name leaves the undo in sight beside the clip", "longName", async ({ page }) => {
  for (const width of [1021, 1100, 1284, 1366, 1440]) {
    await page.setViewport({ width, height: 861 });
    await land(page);
    const [undo, frame] = await page.evaluate(() => [
      document.querySelector(".ed-undo span")!.getBoundingClientRect().right, document.querySelector(".ed-win")!.getBoundingClientRect().left,
    ]);
    assert.ok(undo < frame, `the undo ends at ${undo}, the frame of the clip begins at ${frame}, at ${width}`);
  }
});

// ── What is open ───────────────────────────────────────────────────────────

state("open: writing on a computer", "ready", async ({ page }) => {
  await press(page, "[data-pen]");
  for (const size of [PC, [1366, 768]] as const) {
    await page.setViewport({ width: size[0], height: size[1] });
    await shoot(page, "typing");
    assert.deepEqual(await look(page, true, size[1]), {}, `typing at ${size}`);
    await page.focus("textarea");
    await land(page);
  }
});
for (const tool of ["subtitle", "headline", "logo", "music"]) {
  state(`open: ${tool}`, "ready", async ({ page }) => {
    for (const [width, height] of CLIP_SIZES) {
      await page.setViewport({ width, height });
      await land(page);
      if (!await page.$(".ed-panel")) await press(page, `[data-tool=${tool}]`);
      await shoot(page, `tool-${tool}`);
      const phone = width <= 760;
      assert.equal(await inView(page, ".ed-scr"), "", `the clip stays in view with ${tool} at ${width}x${height}`);
      if (phone) assert.equal(await inView(page, ".ed-done"), "");
      // Last: the measure of the keyboard goes through the words of the open line, and who writes there closes the tool.
      assert.deepEqual(await look(page, !phone, height), {}, `${tool} at ${width}x${height}`);
    }
  });
}
state("open: pictures", "ready", async ({ page }) => {
  await hit(page, 2);
  await press(page, "[data-swap]");
  for (const [width, height] of CLIP_SIZES) {
    await page.setViewport({ width, height });
    await land(page);
    // The measure of the keyboard went through the words, and who writes closes the pictures.
    if (!await page.$("[data-picker]")) await press(page, "[data-swap]");
    await shoot(page, "pictures");
    assert.equal(await inView(page, "[data-picker] button"), "", `the pictures are in view at ${width}x${height}`);
    assert.equal(await inView(page, "[aria-current=true] textarea"), "", `the open line is in view at ${width}x${height}`);
    assert.deepEqual(await look(page, width > 760, height), {}, `pictures at ${width}x${height}`);
  }
});
state("open: timing", "ready", async ({ page }) => {
  await press(page, "[aria-controls=ed-timing]");
  for (const [width, height] of [PC, [1366, 768]] as const) {
    await page.setViewport({ width, height });
    await shoot(page, "timing");
    assert.deepEqual(await look(page, true, height), {}, `timing at ${width}x${height}`);
  }
  await page.setViewport({ width: 390, height: 844 });
  await land(page);
  assert.equal(await seen(page, "[data-strip], [aria-controls=ed-timing]"), 0, "fine timing is for a computer only");
});

// ── Words ──────────────────────────────────────────────────────────────────

state("words are in the clip and in the row at once, and nothing waits for the field to be left", "ready", async ({ page, calls }) => {
  await press(page, "[data-pen]");
  assert.match(await focused(page), /^<textarea/);
  const before = await page.$eval("textarea", (node) => node.value);
  await page.keyboard.type(" ใหม่ ก");
  const said = await calls("edits.setRowText");
  assert.equal(said.length, " ใหม่ ก".length, "every letter is told");
  assert.deepEqual(said.at(-1), ["edits.setRowText", 0, `${before} ใหม่ ก`]);
  assert.equal(await page.$eval("textarea", (node) => node.value), `${before} ใหม่ ก`, "a space stays while somebody types");
  const preview = await page.$eval(".cl-subs", (node) => node.textContent ?? "");
  assert.ok(tight(preview).includes(tight(`${before} ใหม่ ก`)), "the subtitle shows the edit while typing");
  assert.equal(await page.$eval("[data-save]", (node) => node.textContent), "กำลังบันทึก");
  await page.keyboard.press("Enter");
  await land(page);
  assert.equal(await page.$eval("textarea", (node) => node.value), `${before} ใหม่ ก`, "Enter ends the writing and makes no new line");
  assert.doesNotMatch(await focused(page), /^<textarea/);
});
state("a space typed at the end is not lost before the next word", "ready", async ({ page }) => {
  await press(page, "[data-pen]");
  await page.keyboard.type(" ");
  await page.keyboard.type("ก");
  assert.match(await page.$eval("textarea", (node) => node.value), / ก$/);
});
state("an emptied row stays an empty row", "ready", async ({ page, calls }) => {
  await page.click("textarea", { count: 3 });
  await page.keyboard.press("Backspace");
  assert.deepEqual((await calls("edits.setRowText")).at(-1), ["edits.setRowText", 0, ""]);
  await page.keyboard.press("Escape");
  await land(page);
  assert.equal(await page.$eval("textarea", (node) => node.value || node.placeholder), "ไม่มีคำพูด");
  await hit(page, 1);
  assert.equal(await page.$eval('[data-row="0"] .ed-tx', (node) => node.textContent), "ไม่มีคำพูด");
});
state("one step back, also while somebody writes", "ready", async ({ page, calls }) => {
  assert.equal(await page.$eval(".ed-undo", (node) => node.getAttribute("aria-disabled")), "true");
  await press(page, ".ed-undo");
  assert.equal((await calls("history.undo")).length, 0, "nothing to take back");
  const before = await page.$eval("textarea", (node) => node.value);
  await press(page, "[data-pen]");
  await page.keyboard.type("ก");
  await press(page, ".ed-undo");
  assert.equal((await calls("history.undo")).length, 1);
  assert.equal(await page.$eval("textarea", (node) => node.value), before);
  assert.match(await focused(page), /^<textarea/, "the cursor stays in the words");
});
state("what typing does not change, and the way to a new voice", "ready", async ({ page }) => {
  assert.equal(await page.$eval(".ed-voice", (node) => node.textContent), "แก้เฉพาะซับ เสียงพูดเหมือนเดิมอยากเปลี่ยนเสียงพูดด้วย");
  assert.equal(await page.$eval(".ed-voice a", (node) => node.getAttribute("href")), "/dashboard?from=sample-clip");
});
state("an uploaded clip has its own voice: no way to another one", "ownUpload", async ({ page }) => {
  assert.equal(await seen(page, ".ed-voice"), 1);
  assert.equal(await page.$(".ed-voice a"), null);
  assert.equal(await page.$("[data-swap]"), null, "and no pictures to change");
});

// ── The phone's keyboard ───────────────────────────────────────────────────

for (const [name, size, rest] of [["tall", PHONE, 844 - 336], ["low", LOW_PHONE, 664 - 294], ["small", [360, 640], 640 - 290]] as const) {
  state(`phone, ${name}: clip and open row stay above the keyboard`, "ready", async ({ page }) => {
    await hit(page, 3);
    await page.click("[data-pen]");
    await keyboard(page, rest);
    await land(page);
    if (name !== "small") await shoot(page, "typing");
    for (const what of [".ed-scr", "textarea", ".ed-done", ".ed-undo", "[data-save]", ".ed-say"]) assert.equal(await inView(page, what), "", what);
    assert.deepEqual([...await sidewaysScroll(page), ...await pressable(page), ...await lettering(page, skip), ...await contrast(page, skip)], []);
    const stands = () => page.$eval(".ed-clp", (node) => Math.round(node.getBoundingClientRect().top));
    const top = await stands();
    await keyboard(page, rest - 40, 60);
    await land(page);
    assert.equal(await stands(), top + 60, "the page follows the part that is seen");
    await keyboard(page, rest);
    await page.keyboard.type("ก");
    await press(page, ".ed-done");
    await keyboard(page, size[1]);
    await land(page);
    assert.deepEqual(await firstScreen(page, true), [], "after the writing the download is back");
    assert.equal(await present(page), 3);
  }, { size });
}
state("phone: the next row while the keyboard is up", "ready", async ({ page, calls }) => {
  await hit(page, 1);
  await page.click("[data-pen]");
  await keyboard(page, 508);
  await land(page);
  await hit(page, 2);
  assert.equal(await present(page), 2);
  assert.match(await focused(page), /^<textarea/, "the keyboard stays");
  await page.keyboard.type("ก");
  assert.equal((await calls("edits.setRowText")).at(-1)?.[1], 2);
}, { size: PHONE });
for (const [made, look] of [["before the looks were redrawn", undefined], ["today", 2]] as const) state(`the subtitles of a very small clip stand in it as in a large one: made ${made}`, "ready", async ({ page, now, change }) => {
  const { session } = await now();
  await change({ session: { look: { ...session.look, look } } });
  /** The box of the words, in parts of the clip. */
  const box = () => page.evaluate(() => {
    const film = document.querySelector(".cl-film")!.getBoundingClientRect();
    const plate = document.querySelector<HTMLElement>('.cl-subs [data-subtitle-plate="box-rounded"]')
      ?? [...document.querySelectorAll<HTMLElement>(".cl-subs div")].find((node) => node.style.display === "inline-block" && getComputedStyle(node).backgroundColor !== "rgba(0, 0, 0, 0)");
    if (!plate?.textContent?.trim() || getComputedStyle(plate).backgroundColor === "rgba(0, 0, 0, 0)") {
      throw new Error("Expected a caption with text on a visible rounded background");
    }
    const words = plate.getBoundingClientRect();
    if (!words.width || !words.height) throw new Error("The caption has no visible area");
    return { film: Math.round(film.width), wide: words.width / film.width, high: words.height / film.height, middle: (words.top + words.height / 2 - film.top) / film.height };
  });
  await hit(page, 3);
  const large = await box();
  await page.setViewport({ width: LOW_PHONE[0], height: LOW_PHONE[1] });
  await land(page);
  await land(page);
  const small = await box();
  await press(page, "[data-pen]");
  await keyboard(page, 330);
  await land(page);
  await land(page);
  await shoot(page, "typing-row-3");
  const smallest = await box();
  assert.ok(large.film > 300 && smallest.film < small.film, `a computer (${large.film}), and a phone with its keyboard up (${smallest.film})`);
  for (const now of [small, smallest]) {
    for (const what of ["wide", "high", "middle"] as const) {
      assert.ok(Math.abs(now[what] - large[what]) < .05, `${what} at ${now.film} px: ${now[what].toFixed(3)}, at ${large.film} px: ${large[what].toFixed(3)}`);
    }
  }
});
state("phone: writing a headline keeps the clip in view", "ready", async ({ page }) => {
  await press(page, "[data-tool=headline]");
  await page.click(".ed-panel textarea");
  await keyboard(page, 370);
  await land(page);
  await shoot(page, "headline-keyboard");
  for (const what of [".ed-scr", ".ed-panel textarea", ".ed-done"]) assert.equal(await inView(page, what), "", what);
  await page.keyboard.type("ก");
  await press(page, ".ed-done");
  assert.equal(await page.$(".ed-panel"), null);
  assert.match(await focused(page), /data-tool="headline"/, "the focus goes back to the tool");
}, { size: LOW_PHONE });
state("phone: a line that was hidden does not come back for a moment when the page winds the list itself", "savingRefused", async ({ page }) => {
  await page.evaluate(() => {
    const seen = window as unknown as { __shown: number };
    seen.__shown = 0;
    const list = document.querySelector(".ed-col")!;
    // Only this page winds it here: whatever takes the mark away after the event did it for nothing.
    list.addEventListener("scroll", () => { if (!list.querySelector("[data-cut]")) seen.__shown += 1; });
  });
  for (const [width, height] of [LOW_PHONE, PHONE, LOW_PHONE]) {
    await page.setViewport({ width, height });
    await page.evaluate(() => { document.querySelector(".ed-col")!.scrollTop = 40; });
    await until(page, () => document.querySelector(".ed-col")!.scrollTop === 40 && !!document.querySelector("[data-cut]"));
    await page.evaluate(() => { (window as unknown as { __shown: number }).__shown = 0; });
  }
  await page.setViewport({ width: PHONE[0], height: PHONE[1] });
  await until(page, () => document.querySelector(".ed-col")!.scrollTop === 0 && !!document.querySelector("[data-cut]"));
  await land(page);
  assert.equal(await page.evaluate(() => (window as unknown as { __shown: number }).__shown), 0);
}, { size: PHONE });
state("phone: whole rows only, and how many are still below", "tenMinutes", async ({ page }) => {
  const look = () => page.evaluate(() => {
    const list = document.querySelector(".ed-col")!.getBoundingClientRect();
    const halves = window.__look.within("[data-row]").filter((line) => {
      const box = line.getBoundingClientRect();
      return box.bottom > list.top + 2 && box.top < list.bottom - 2 && (box.top < list.top - 2 || box.bottom > list.bottom + 2);
    }).length;
    const whole = window.__look.within("[data-row]").filter((line) => { const box = line.getBoundingClientRect(); return box.top >= list.top - 2 && box.bottom <= list.bottom + 2; });
    return { halves, last: Number(whole.at(-1)!.dataset.row), more: window.__look.within(".ed-more")[0]?.textContent ?? "" };
  });
  const first = await look();
  assert.equal(first.halves, 0, "before the list is wound");
  assert.equal(first.more, `อีก ${149 - first.last} ประโยค`);
  await page.click(".ed-more");
  // It goes away while the list moves. The word that was there before the press is not waited for.
  await page.waitForFunction((before) => {
    const more = document.querySelector<HTMLElement>(".ed-more")!;
    return !more.hidden && more.textContent !== before;
  }, { timeout: PATIENCE_MS }, first.more);
  const next = await look();
  assert.ok(next.last > first.last, `the list went on (${first.last} to ${next.last})`);
  assert.equal(next.halves, 0, "after the list was wound");
  assert.equal(next.more, `อีก ${149 - next.last} ประโยค`);
}, { size: PHONE });

// ── Rows and time ──────────────────────────────────────────────────────────

state("a press jumps to the row, with the mouse and with the keyboard", "ready", async ({ page, now }) => {
  const { session } = await now();
  await hit(page, 4);
  assert.equal(await present(page), 4);
  assert.ok(Math.abs(await filmAt(page) * 1_000 - session.rows[4].startMs) < 60, "the film is there too");
  await page.focus('[data-row="1"] .ed-hit');
  await page.keyboard.press("Enter");
  await land(page);
  assert.equal(await present(page), 1);
  assert.match(await focused(page), /data-pen/, "the focus goes on in the open row");
});
state("a pressed row plays to its end and waits there", "ready", async ({ page, now }) => {
  const { session } = await now();
  await hit(page, 2);
  await until(page, () => !(document.querySelector(".cl-film video") as HTMLVideoElement).paused);
  await until(page, () => (document.querySelector(".cl-film video") as HTMLVideoElement).paused);
  await land(page);
  const at = await filmAt(page) * 1_000;
  assert.ok(at > session.rows[2].startMs + 200 && at < session.rows[2].endMs, `stopped at ${at} of ${session.rows[2].endMs}`);
  assert.equal(await present(page), 2);
}, { moving: true });
for (const size of [PC, PHONE]) {
  state(`with less motion nothing moves by itself, ${size[0]} wide`, "saving", async ({ page, now }) => {
    const { session } = await now();
    const moves = () => page.evaluate(() => document.getAnimations().filter((one) => one.playState === "running").length);
    assert.equal(await moves(), 0);
    await hit(page, 2);
    await press(page, "[data-tool=subtitle]");
    assert.equal(await moves(), 0);
    assert.equal(await page.$eval(".cl-film video", (film) => (film as HTMLVideoElement).paused), true, "a pressed row does not play");
    assert.ok(Math.abs(await filmAt(page) * 1_000 - session.rows[2].startMs) < 60, "the film stands at its start");
  }, { size });
}
state("play, pause, and the open row goes with the clip", "ready", async ({ page, now }) => {
  const { session } = await now();
  await page.focus(".ed-track");
  const almost = Math.floor(session.rows[1].startMs / 1_000);
  for (let step = 0; step < almost; step += 1) await page.keyboard.press("ArrowRight");
  await land(page);
  assert.equal(await present(page), 0);
  assert.equal(await page.$eval(".ed-track", (node) => node.getAttribute("aria-valuetext")), `0:0${almost}`);
  await page.click(".ed-play");
  await until(page, () => document.querySelector("[aria-current=true]")?.getAttribute("data-row") === "1");
  assert.equal(await page.$eval(".ed-play", (node) => node.getAttribute("aria-label")), "หยุด");
  await page.click(".ed-play");
  await until(page, () => document.querySelector(".ed-play")?.getAttribute("aria-label") === "เล่น");
}, { moving: true });
state("the way through the clip can be pulled", "ready", async ({ page }) => {
  const box = await (await page.$(".ed-track"))!.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .4, box.y + box.height / 2, { steps: 4 });
  assert.equal(await present(page), 0, "the list waits until it is let go");
  await page.mouse.move(box.x + box.width * .8, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await land(page);
  const at = await filmAt(page);
  assert.ok(Math.abs(at - 18.7 * .8) < .3, `the film stands at ${at}`);
  assert.ok(await present(page) >= 3);
  const lamp = await page.$eval(".ed-track .ed-lamp", (node) => parseFloat((node as HTMLElement).style.left));
  assert.ok(Math.abs(lamp - 80) < 2, `the lamp stands at ${lamp}%`);
});
state("?t= opens at that row", "ready", async ({ page, now }) => {
  const { session } = await now();
  assert.equal(await present(page), 3);
  await until(page, () => (document.querySelector(".cl-film video") as HTMLVideoElement).currentTime > 1);
  assert.ok(Math.abs(await filmAt(page) * 1_000 - session.rows[3].startMs) < 60);
  assert.equal(await inView(page, "[aria-current=true]"), "");
}, { props: { startMs: CLIP_SAMPLES.ready().session.rows[3].startMs + 400 } });
state("?t= in a long clip, on a phone", "tenMinutes", async ({ page }) => {
  assert.equal(await present(page), 120);
  assert.equal(await inView(page, "[aria-current=true] .ed-line"), "");
}, { size: LOW_PHONE, props: { startMs: 481_000 } });
state("a clip with new pictures in it goes on at the same row", "ready", async ({ page, change }) => {
  await hit(page, 3);
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __rows: string[] }).__rows = seen;
    new MutationObserver(() => seen.push(document.querySelector("[aria-current=true]")?.getAttribute("data-row") ?? "")).observe(document.querySelector("ol")!, { subtree: true, childList: true, attributes: true });
  });
  const before = await filmAt(page);
  await change({ session: { baseJobId: "job-2", player: { previewVideoUrl: "/create/doodle/small.mp4?pictures=new" } } });
  await page.waitForFunction((at) => { const film = document.querySelector(".cl-film video") as HTMLVideoElement; return film.src.includes("pictures=new") && Math.abs(film.currentTime - at) < .1; }, { timeout: PATIENCE_MS }, before);
  await land(page);
  assert.equal(await present(page), 3);
  assert.deepEqual(await page.evaluate(() => (window as unknown as { __rows: string[] }).__rows.filter((row) => row !== "3")), [], "and never showed another one on the way");
});

// ── Tools, pictures, timing ────────────────────────────────────────────────

state("a tool shows what is set, changes it at once, and closes", "ready", async ({ page, calls }) => {
  assert.equal(await page.$eval("[data-tool=subtitle] small", (node) => node.textContent), "แบบของคลิปนี้");
  await press(page, "[data-tool=subtitle]");
  assert.equal(await page.$eval("[data-tool=subtitle]", (node) => node.getAttribute("aria-expanded")), "true");
  await press(page, ".ed-panel button");
  assert.equal((await calls("edits.setLook")).length, 1);
  assert.equal(await page.$eval("[data-tool=subtitle] small", (node) => node.textContent), "ปกติ");
  await press(page, "[data-tool=music]");
  assert.equal(await page.$$eval(".ed-panel", (all) => all.length), 1, "one tool at a time");
  await page.keyboard.press("Escape");
  await land(page);
  assert.equal(await page.$(".ed-panel"), null);
  assert.match(await focused(page), /data-tool="music"/);
});
state("another picture: only for a row that has one, given to the clip at once", "presenter", async ({ page, calls }) => {
  assert.equal(await page.$("[data-swap]"), null, "the presenter's row has no picture to change");
  const small = await page.$eval("[data-row='0'] .ed-pic video", (video) => video.getAttribute("src")!.split("#t="));
  assert.equal(small[0], await page.$eval(".cl-film video", (video) => video.getAttribute("src")!.replace(/#.*/, "")), "it shows its moment of the clip");
  assert.ok(Number(small[1]) > 0);
  await hit(page, 1);
  await press(page, "[data-swap]");
  assert.equal(await page.$eval("[data-swap]", (node) => node.getAttribute("aria-expanded")), "true");
  await press(page, "[data-picker] button");
  const [, window_, choice] = (await calls("edits.setPicture"))[0] as [string, number, { kind: string }];
  assert.equal(String(window_), await page.$eval("[data-picker]", (node) => (node as HTMLElement).dataset.picker), "the window of this row");
  assert.equal(choice.kind, "stock");
  await page.keyboard.press("Escape");
  await land(page);
  assert.equal(await page.$("[data-picker]"), null);
  assert.match(await focused(page), /data-swap/);
  await press(page, "[data-swap]");
  await press(page, "[data-pen]");
  assert.equal(await page.$("[data-picker]"), null, "writing closes the pictures");
});
/** The library of the real picker, and an AI picture whose answer comes with `made`. */
const pictureServer = () => {
  const made = Promise.withResolvers<void>();
  return { made: () => made.resolve(), answer: async ({ path }: { path: string }) => {
    if (path.endsWith("/search")) return { body: { candidates: [] } };
    if (!path.endsWith("/generate")) return null;
    await made.promise;
    return { body: { src: "/create/doodle/small.jpg", clipDuration: 5, imageJobId: "image-1", balanceAfter: 38, allowanceRemaining: null } };
  } };
};
check("a picture on its way: its line says so, also when nothing can be changed, and nothing is called saved before it is in", async () => {
  const server = pictureServer();
  const { page, change, calls, close } = await open("ready", { answer: server.answer, props: { noPictures: true } }, real);
  const line = () => page.$eval('[data-row="2"]', (node) => [node.querySelector(".ed-pic .ed-dot") !== null, [...node.querySelectorAll("p[aria-busy], .sr-only")].map((one) => one.textContent).join()]);
  const sign = () => page.$eval("[data-save]", (node) => node.textContent);
  await hit(page, 2);
  await press(page, "[data-swap]");
  assert.deepEqual([await line(), await sign()], [[false, ""], "บันทึกแล้ว"]);
  await press(page, ".pic-act:last-of-type");
  await press(page, "dialog:modal .pk-go");
  await until(page, () => document.querySelector('[data-row="2"] .ed-pic .ed-dot') !== null);
  assert.deepEqual([(await line())[0], await sign()], [true, "บันทึกแล้ว"], "being made: nothing of it could be saved");
  // The others are being put in.
  await change({ session: { puttingPicturesIn: true } });
  assert.deepEqual(await line(), [true, "กำลังสร้าง"]);
  for (const [width, height] of CLIP_SIZES) {
    await page.setViewport({ width, height });
    await shoot(page, "picture-on-its-way");
    assert.deepEqual(await look(page, true, height), {}, `at ${width}x${height}`);
  }
  await page.setViewport({ width: PC[0], height: PC[1] });
  server.made();
  await until(page, () => document.querySelector("[data-save]")!.textContent === "ยังไม่ได้บันทึก");
  assert.deepEqual(await line(), [true, "กำลังสร้าง"]);
  await hit(page, 1);
  assert.equal((await line())[0], true, "also when the line is closed");
  await shoot(page, "picture-waits");
  // Whoever goes to the detailed editor now would lose it.
  await page.evaluate(() => [...document.querySelectorAll("button")].find((one) => one.textContent === "ปรับแบบละเอียด")!.click());
  await land(page);
  assert.deepEqual([(await calls("saveNow")).length, await went(page)], [1, "/clip/sample-clip/edit"]);
  await change({ session: { puttingPicturesIn: false }, props: {} });
  await until(page, () => document.querySelector("[data-save]")!.textContent === "บันทึกแล้ว");
  assert.deepEqual(await line(), [false, ""]);
  assert.deepEqual((await calls("edits.setPicture")).at(-1)!.slice(1), [2, { kind: "ai", src: "/create/doodle/small.jpg", imageJobId: "image-1", clipDuration: 5 }]);
  await close();
});
check("a picture on its way in a long clip: its line says so and stops saying so, wherever the person is by then", async () => {
  const server = pictureServer();
  const { page, close } = await open("tenMinutes", { answer: server.answer }, real);
  const says = () => page.$eval('[data-row="2"] .ed-pic', (node) => node.querySelector(".ed-dot") !== null);
  await hit(page, 2);
  await press(page, "[data-swap]");
  await press(page, ".pic-act:last-of-type");
  await press(page, "dialog:modal .pk-go");
  await hit(page, 45);
  assert.deepEqual([await present(page), await says()], [45, true]);
  server.made();
  await until(page, () => document.querySelector('[data-row="2"] .ed-pic .ed-dot') === null);
  await close();
});
for (const name of ["picturesFixed", "puttingPicturesIn", "loadingWithRows"] as const) {
  state(`no other picture now: ${name}`, name, async ({ page, calls }) => {
    await hit(page, 2);
    assert.equal(await present(page), 2);
    assert.equal(await page.$("[data-swap]"), null);
    await press(page, "[data-pen]");
    await page.keyboard.type("ก");
    assert.equal((await calls("edits.setRowText")).length, 1, "the words can be changed");
    if (name === "picturesFixed") return;
    await press(page, "[data-tool=subtitle]");
    assert.equal(await page.$eval(".ed-panel button", (node) => node.matches(":disabled")), true, "a tool can be looked at and not used");
  });
}
state("a joint is moved, and the clip shows the moment", "ready", async ({ page, calls }) => {
  await press(page, "[aria-controls=ed-timing]");
  await press(page, '[data-joint="1"]');
  const [, index, seconds] = (await calls("edits.moveJoint"))[0] as [string, number, number];
  assert.equal(index, 1);
  assert.equal(await page.evaluate(() => (window as unknown as { __landed: number }).__landed), seconds * 1_000, "the strip is told where it landed");
  assert.ok(Math.abs(await filmAt(page) - seconds) < .08);
});
state("what an AI agent changed: its rows are marked, and the way back", "agentChangedRows", async ({ page, calls }) => {
  assert.equal(await page.$eval("[data-agent]", (node) => (node as HTMLElement).dataset.agent), "2");
  assert.deepEqual(await page.$$eval("[data-tag]", (all) => all.map((tag) => tag.closest<HTMLElement>("[data-row]")!.dataset.row)), ["1", "4"]);
  for (const turn of [1, 2]) {
    await press(page, `[data-agent] button:nth-of-type(${turn})`);
    assert.equal((await calls("reload")).length, turn);
  }
});
state("a way back that was refused: the page keeps saying that the clip was changed elsewhere, until something is changed here", "agentChangedRows", async ({ page, change, now }) => {
  const note = () => page.$$eval(".ed-notes > .ed-tip", (all) => all.map((one) => one.textContent));
  await press(page, "[data-agent] button:nth-of-type(2)");
  assert.deepEqual(await note(), [], "the strip of the agent says it as long as it is there");
  await change({ session: { agentChanges: null } });
  assert.equal(await page.$("[data-agent]"), null);
  assert.deepEqual(await note(), ["คลิปนี้ถูกแก้จากที่อื่น โหลดอันล่าสุดให้แล้ว"]);
  assert.equal(await inView(page, ".ed-notes > .ed-tip"), "");
  await change({ session: { changes: (await now()).session.changes + 1 } });
  assert.deepEqual(await note(), []);
}, { size: LOW_PHONE });
state("no joint to move, no button for it: an uploaded clip", "ownUpload", async ({ page }) => {
  assert.equal(await page.$("[aria-controls=ed-timing]"), null);
});
state("no joint to move, no button for it: one picture, or none that is long enough", "ready", async ({ page, change, now }) => {
  const { windows } = (await now()).session;
  assert.ok(await page.$("[aria-controls=ed-timing]"));
  await press(page, "[aria-controls=ed-timing]");
  await change({ session: { windows: windows.slice(0, 1) } });
  assert.equal(await page.$("[aria-controls=ed-timing]"), null);
  assert.equal(await page.$("#ed-timing"), null, "and no strip without its button");
  await change({ session: { windows: windows.slice(0, 2).map((one, place) => ({ ...one, startMs: place * 900, endMs: (place + 1) * 900 })) } });
  assert.equal(await page.$("[aria-controls=ed-timing]"), null);
});

// ── Notes, file, leaving ───────────────────────────────────────────────────

state("a newer version from elsewhere: this browser's own can be put back", "savingRefused", async ({ page, calls, now }) => {
  const { session } = await now();
  assert.equal(await page.$eval(".ed-back", (node) => node.textContent), [session.restore!.title, session.restore!.description, session.restore!.restoreLabel, session.restore!.discardLabel].join(""));
  await press(page, ".ed-back .pk-b2");
  await press(page, ".ed-back .pk-lk");
  assert.deepEqual((await calls()).filter(([name]) => String(name).startsWith("restore.")).map(([name]) => name), ["restore.restore", "restore.discard"]);
});
state("without the net: said once, the words are kept, and there is no way to the detailed editor", "offline", async ({ page, change }) => {
  assert.equal(await page.$eval("[data-save]", (node) => node.textContent), "ยังไม่ได้บันทึก");
  assert.equal(await page.$eval("[role=alert]", (node) => node.textContent), "ที่แก้ไว้อยู่ในเครื่องนี้ บันทึกได้แล้วจะเข้าไปในไฟล์");
  const detail = () => page.$$eval("button", (all) => all.filter((one) => one.textContent === "ปรับแบบละเอียด").length);
  assert.equal(await detail(), 0);
  await change({ session: { offline: false, save: "saved" } });
  assert.equal(await page.$("[role=alert]"), null);
  assert.equal(await page.$eval("[data-save]", (node) => node.textContent), "บันทึกแล้ว");
  assert.equal(await detail(), 1);
});
for (const unsaved of [false, true]) {
  state(`to the detailed editor ${unsaved ? "not before everything is saved" : "after everything is saved"}`, "ready", async ({ page, calls }) => {
    await page.evaluate(() => { const link = [...document.querySelectorAll("button")].find((one) => one.textContent === "ปรับแบบละเอียด")!; link.click(); link.click(); });
    await land(page);
    assert.equal((await calls("saveNow")).length, 1, "a double press saves once");
    assert.equal(await went(page), unsaved ? "/clip/sample-clip/edit" : "/video-editor?projectId=sample-clip&detail=1");
  }, { props: { unsaved } });
}
state("the row without words is one press away", "emptyRow", async ({ page }) => {
  await press(page, ".ed-file .pk-go");
  assert.equal(await present(page), 3);
  assert.match(await focused(page), /^<textarea/);
});
state("the offer comes after the file, not before", "ready", async ({ page, change }) => {
  assert.equal(await page.$("[data-offer]"), null);
  await change({ file: { state: "started", handedOver: true } });
  assert.equal(await inView(page, "[data-offer]"), "", "and is seen");
}, { size: LOW_PHONE });
state("the way back, and the order of the keyboard", "ready", async ({ page }) => {
  assert.equal(await page.$eval(".ed-bk", (node) => node.getAttribute("href")), "/videos");
  const { order, problems } = await focusOrder(page, skip);
  assert.deepEqual(problems, []);
  const place = (name: string) => order.findIndex((one) => one.startsWith(name));
  const wanted = ["ชื่อคลิป", "ข้อความของช่วงนี้", "แก้ข้อความ", "เปลี่ยนภาพ", "ไปที่", "เลื่อนไปตามคลิป", "เล่น", "ซับ", "เพลง", "ดาวน์โหลดคลิป"].map(place);
  assert.ok(wanted.every((one, turn) => one >= 0 && (!turn || one > wanted[turn - 1])), `${wanted} in ${order.join(" | ")}`);
});

// ── 150 rows on a slow computer ────────────────────────────────────────────

let quick: ReturnType<typeof openHarness> | undefined;
let slowOnes = 2;
for (const [name, size] of [["computer", PC], ["phone", PHONE]] as const) {
  check(`150 rows: every press is answered in time (${name})`, async () => {
    const clip = await (await (quick ??= openHarness({ frame: true, view, stubs: { ...NO_NET, ...PRODUCTION } }))).open("tenMinutes", { size });
    const { page } = clip;
    await shoot(page, "tenMinutes");
    await answersInTime(page, name, size === PHONE);
    await clip.close();
    if (!(slowOnes -= 1)) await page.browser().close();
  });
}

await harness.finish();
