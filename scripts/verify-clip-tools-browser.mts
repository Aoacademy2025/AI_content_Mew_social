/**
 * The four tools of the edit page (`src/components/clip/tools/`) in a real browser, standing in the real edit page: what
 * each one shows for a setting, what it hands over when something is chosen, the listening list, and how the open panel
 * measures on computer and phone. The rest of the page are stand-ins of this file.
 *
 * CLIP_SHOTS=<dir>, CLIP_ONLY=<words>: see `clip-browser-harness.mts`.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "puppeteer";
import {
  CLIP_SIZES, PATIENCE_MS, contrast, firstScreen, focusOrder, land, lettering, openHarness, shoot, sidewaysScroll, targets,
  type Answerer, type OpenClip, type OpenOptions,
} from "./clip-browser-harness.mts";
import { inView, withoutMore, wrong } from "./clip-edit-measures.mts";
import type { ClipSampleName } from "./fixtures/clip-session";

const PC = [1440, 900] as const;
const PHONE = [390, 844] as const;
const LOW_PHONE = [390, 664] as const;

const view = String.raw`
import { ClipFileStatus as FileStatus } from "./src/components/clip/clip-file-status";
import { ClipName as Name } from "./src/components/clip/clip-name";
import { ClipPlayer } from "./src/components/clip/clip-player";
import { EditPage } from "./src/components/clip/edit-page";
import { headlineTool } from "./src/components/clip/tools/headline-tool";
import { logoTool } from "./src/components/clip/tools/logo-tool";
import { musicTool } from "./src/components/clip/tools/music-tool";
import { subtitleTool } from "./src/components/clip/tools/subtitle-tool";

history.replaceState(null, "", "/clip/sample-clip/edit");

const none = () => null;
const parts = {
  Player: ClipPlayer, Name, FileStatus, OfferStrip: none, PicturePicker: none, TimingStrip: none, AiChanges: none, AiTag: none,
  agentRows: () => new Set(), subtitle: subtitleTool, headline: headlineTool, logo: logoTool, music: musicTool,
};

/** The session and the history do with a change what the real ones do, as far as the tools can see it. */
const View = ({ session, file, history, phone }) => {
  const mine = {
    ...history,
    edits: {
      ...history.edits,
      setLook: (patch) => { history.edits.setLook(patch); session.setLook(patch); },
      // Without words a headline is off, as the real setter has it.
      setHeadline: (patch) => { history.edits.setHeadline(patch); session.setHeadline({ ...patch, ...({ ...session.headline, ...patch }.headline.trim() ? {} : { enabled: false }) }); },
      setLogo: (next) => { history.edits.setLogo(next); session.setLogo(next); },
      setMusic: (patch) => { history.edits.setMusic(patch); session.setMusic(patch); },
      uploadLogo: async (file) => {
        history.edits.uploadLogo(file);
        session.setLogo({ enabled: true, assetId: "new-logo", position: "top-right", sizePct: 18, opacity: 1 });
        return true;
      },
    },
  };
  return <EditPage session={session} file={file} history={mine} surface={phone ? "edit_mobile" : "edit_desktop"} startMs={null} parts={parts} />;
};`;

// The faces of the subtitles are Google's and are fetched by the browser: no net in this check.
const NO_NET = { "@/components/subtitle-fonts": "export const SubtitleFonts = () => null;" };
const harness = await openHarness({ frame: true, view, stubs: NO_NET });
const { check } = harness;

const TRACKS = {
  tracks: [{ filename: "sample.mp3", title: "เช้าวันใหม่" }, { filename: "calm.mp3", title: "สบายๆ" }],
  userTracks: [{ filename: "mine.mp3", title: "เพลงของฉัน" }],
};
// A track that is listened to stays on its way: the button keeps playing as long as the check looks.
const answer: Answerer = ({ path: asked }) => asked === "/api/music" ? { body: TRACKS } : asked.startsWith("/api/music/") ? "never" : null;

async function open(sample: ClipSampleName, options: OpenOptions = {}) {
  const clip = await harness.open(sample, { answer, ...options });
  // On a phone this page lies over the menu: its first screen is the whole window.
  await clip.page.evaluate(() => {
    const { room } = window.__look;
    window.__look.room = () => getComputedStyle(document.querySelector("[data-clip-page]")!).position === "fixed" ? { top: 0, floor: window.innerHeight } : room();
  });
  return clip;
}
/** The state with one tool open; every error of the browser fails it. */
const state = (name: string, sample: ClipSampleName, tool: string, does: (clip: OpenClip) => Promise<void>, options: OpenOptions = {}) =>
  check(name, async () => {
    const clip = await open(sample, options);
    await press(clip.page, `[data-tool=${tool}]`);
    await does(clip);
    await clip.close();
  });

// ── Helpers ────────────────────────────────────────────────────────────────

const press = async (page: Page, selector: string) => { await page.click(selector); await land(page); };
/** What stands on the tool's own button. */
const now = (page: Page, tool: string) => page.$eval(`[data-tool=${tool}] small`, (node) => node.textContent);
const heads = (page: Page) => page.$$eval(".ed-panel h2", (all) => all.map((one) => (one as HTMLElement).textContent!.replace(/\s+/g, " ").trim()));
/** Every choice of the open panel: its name, then "on" or "off" for what is marked, "shut" when it cannot be pressed. */
const choices = (page: Page) => page.$$eval(".ed-panel input[type=radio]", (all) => (all as HTMLInputElement[]).map((one) =>
  `${one.getAttribute("aria-label") ?? one.labels![0].innerText.trim()}${one.checked ? " *" : ""}${one.matches(":disabled") ? " (shut)" : ""}`));
/** Presses the choice with this name, as a finger does: on what is drawn for it. */
async function pick(page: Page, name: string) {
  const id = await page.evaluate((wanted) => {
    const found = [...document.querySelectorAll<HTMLInputElement>(".ed-panel input[type=radio]")]
      .find((one) => (one.getAttribute("aria-label") ?? one.labels![0].innerText.trim()) === wanted);
    if (!found) return "";
    found.labels![0].setAttribute("data-pick", "");
    return "[data-pick]";
  }, name);
  assert.ok(id, `there is no choice "${name}"`);
  await page.$eval(id, (node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.click(id);
  await page.$eval(id, (node) => node.removeAttribute("data-pick"));
  await land(page);
}
/** What was handed to the page since the last look. */
const handed = async (clip: OpenClip, what: string, since = 0) => (await clip.calls(`edits.${what}`)).slice(since).map(([, given]) => given);
const said = (page: Page, selector: string) => page.$$eval(selector, (all) => all.map((one) => one.textContent));
const focused = (page: Page) => page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120) ?? "");

// ── ซับ ────────────────────────────────────────────────────────────────────

const WHITE = { textColor: "#FFFFFF", highlightKeywords: false };
const PLAIN = { preset: "box-rounded", effect: "fade", ...WHITE };
const WORDS = { preset: "stroke", effect: "karaoke", accentColor: "#FFA02E", ...WHITE };
const BARE = { preset: "shadow", effect: "fade", ...WHITE };

state("ซับ: the three looks and the three sizes hand over exactly their values", "ready", "subtitle", async (clip) => {
  const { page } = clip;
  const { session: { madeLook: made } } = await clip.now();
  // The clip was made in ปกติ before the looks were redrawn: ปกติ here is today's, and its own can be had back.
  assert.deepEqual(await choices(page), ["แบบของคลิปนี้ *", "ปกติ", "เน้นคำ", "ไม่มีกรอบ", "เล็ก", "กลาง *", "ใหญ่"]);
  assert.deepEqual(await heads(page), ["หน้าตาซับ", "ขนาด กลาง"]);
  assert.equal(await now(page, "subtitle"), "แบบของคลิปนี้");
  for (const [word, look] of [["ปกติ", { ...PLAIN, look: 2 }], ["เน้นคำ", { ...WORDS, look: 2 }], ["ไม่มีกรอบ", { ...BARE, look: 2 }], ["แบบของคลิปนี้", { ...PLAIN, accentColor: made.accentColor }], ["ปกติ", { ...PLAIN, look: 2 }]] as const) {
    const before = (await handed(clip, "setLook")).length;
    await pick(page, word);
    assert.deepEqual(await handed(clip, "setLook", before), [look], word);
    assert.ok((await choices(page)).includes(`${word} *`), `${word} is marked`);
    assert.equal(await now(page, "subtitle"), word);
  }
  for (const [word, fontSize] of [["ใหญ่", 104], ["เล็ก", 72], ["กลาง", 86]] as const) {
    const before = (await handed(clip, "setLook")).length;
    await pick(page, word);
    assert.deepEqual(await handed(clip, "setLook", before), [{ fontSize }], word);
    assert.deepEqual(await heads(page), ["หน้าตาซับ", `ขนาด ${word}`]);
  }
  // What is chosen already changes nothing and is no step of ย้อนกลับ.
  const before = (await handed(clip, "setLook")).length;
  await pick(page, "กลาง");
  await pick(page, "ปกติ");
  assert.deepEqual(await handed(clip, "setLook", before), []);
  // An older clip put on ปกติ before the looks were redrawn: ปกติ again is today's.
  const older = { ...made, preset: "beast" as const, effect: "pop" as const };
  await clip.change({ session: { look: made, madeLook: older } });
  assert.equal(await now(page, "subtitle"), "ปกติ");
  const pressed = (await handed(clip, "setLook")).length;
  await pick(page, "ปกติ");
  assert.deepEqual(await handed(clip, "setLook", pressed), [{ ...PLAIN, look: 2 }]);
  // A clip of today in one of the three has nothing to add for "as the clip was made".
  const today = { ...made, look: 2 as const };
  await clip.change({ session: { look: today, madeLook: today } });
  assert.deepEqual(await choices(page), ["ปกติ *", "เน้นคำ", "ไม่มีกรอบ", "เล็ก", "กลาง *", "ใหญ่"]);
});

state("ซับ: a look and a size of none of the choices stay, and the look of the clip can be had back", "ready", "subtitle", async (clip) => {
  const { page } = clip;
  const { session } = await clip.now();
  const made = { ...session.look, preset: "beast" as const, effect: "pop" as const, textColor: "#FFFFFF", accentColor: "#FFE500", highlightKeywords: true, fontSize: 94 };
  await clip.change({ session: { look: made, madeLook: made } });
  assert.deepEqual(await choices(page), ["แบบของคลิปนี้ *", "ปกติ", "เน้นคำ", "ไม่มีกรอบ", "เล็ก", "กลาง", "ใหญ่"]);
  assert.deepEqual(await heads(page), ["หน้าตาซับ", "ขนาดของคลิปนี้"]);
  assert.equal(await now(page, "subtitle"), "แบบของคลิปนี้");
  assert.deepEqual(await handed(clip, "setLook"), []);
  await pick(page, "ปกติ");
  assert.equal(await now(page, "subtitle"), "ปกติ");
  await pick(page, "แบบของคลิปนี้");
  // The look as it was made, and the size as it is.
  assert.deepEqual(await handed(clip, "setLook", 1), [{ preset: "beast", effect: "pop", textColor: "#FFFFFF", accentColor: "#FFE500", highlightKeywords: true }]);
  // Another colour, say from the detailed editor: it is no look of the list.
  await clip.change({ session: { look: { ...made, textColor: "#FF0000" } } });
  assert.deepEqual(await choices(page), ["แบบของคลิปนี้", "ปกติ", "เน้นคำ", "ไม่มีกรอบ", "เล็ก", "กลาง", "ใหญ่"]);
  assert.equal(await now(page, "subtitle"), "");
  // A clip of today has its own look back as today's.
  const today = { ...made, look: 2 as const };
  await clip.change({ session: { look: { ...today, ...PLAIN }, madeLook: today } });
  const before = (await handed(clip, "setLook")).length;
  await pick(page, "แบบของคลิปนี้");
  assert.deepEqual(await handed(clip, "setLook", before), [{ preset: "beast", effect: "pop", textColor: "#FFFFFF", accentColor: "#FFE500", highlightKeywords: true, look: 2 }]);
});

// ── พาดหัว ─────────────────────────────────────────────────────────────────

const FIRST = 4675;

state("พาดหัว: the words and how long it stands", "ready", "headline", async (clip) => {
  const { page } = clip;
  const { session } = await clip.now();
  assert.deepEqual(await heads(page), ["พาดหัวบนคลิป", "ให้เห็น"]);
  assert.equal(await page.$eval(".ed-panel textarea", (node) => (node as HTMLTextAreaElement).value), session.headline.headline);
  assert.deepEqual(await choices(page), ["แค่ช่วงแรก *", "ตลอดคลิป", "ไม่ใส่พาดหัว"]);
  assert.equal(await now(page, "headline"), "แค่ช่วงแรก");

  await page.click(".ed-panel textarea", { count: 3 });
  await page.keyboard.down("Control");
  await page.keyboard.press("a");
  await page.keyboard.up("Control");
  await page.keyboard.type("กาแฟ ดี");
  // Words and nothing else: so the history takes them for one step back.
  const typed = await handed(clip, "setHeadline");
  assert.deepEqual(typed.at(-1), { headline: "กาแฟ ดี" });
  assert.deepEqual([...new Set(typed.flatMap((patch) => Object.keys(patch as object)))], ["headline"]);
  assert.equal(await page.$eval(".ed-panel textarea", (node) => (node as HTMLTextAreaElement).value), "กาแฟ ดี", "the space stays while it is written");

  // Emptied: the words go, and nothing fills them in again behind the person's back.
  await page.click(".ed-panel textarea", { count: 3 });
  await page.keyboard.down("Control");
  await page.keyboard.press("a");
  await page.keyboard.up("Control");
  await page.keyboard.press("Backspace");
  assert.deepEqual((await handed(clip, "setHeadline")).at(-1), { headline: "" });

  assert.equal(await now(page, "headline"), "ไม่ใส่");

  // Writing turns it on again, once; what follows is words alone.
  const emptied = (await handed(clip, "setHeadline")).length;
  await page.keyboard.type("ใ", { delay: 50 });
  await land(page);
  await page.keyboard.type("หม่");
  await land(page);
  const again = await handed(clip, "setHeadline", emptied);
  assert.deepEqual(again[0], { enabled: true, headline: "ใ" });
  assert.deepEqual(again.at(-1), { headline: "ใหม่" });
  for (const [word, patch] of [
    ["ตลอดคลิป", { enabled: true, durationMs: 18_700, timeChosen: true }],
    ["ไม่ใส่พาดหัว", { enabled: false }],
    ["แค่ช่วงแรก", { enabled: true, durationMs: FIRST, timeChosen: true }],
  ] as const) {
    const before = (await handed(clip, "setHeadline")).length;
    await pick(page, word);
    assert.deepEqual(await handed(clip, "setHeadline", before), [patch], word);
  }
  assert.equal(await now(page, "headline"), "แค่ช่วงแรก");
});

state("พาดหัว: long clips, a length of none of the choices, and no headline", "ready", "headline", async (clip) => {
  const { page } = clip;
  const { session } = await clip.now();
  const headline = session.headline;
  await clip.change({ session: { durationMs: 60_000, headline: { ...headline, durationMs: 20_000 } } });
  assert.deepEqual(await choices(page), ["แค่ช่วงแรก", "20 วินาทีแรก *", "ไม่ใส่พาดหัว"]);
  assert.equal(await now(page, "headline"), "20 วินาทีแรก");
  await pick(page, "แค่ช่วงแรก");
  assert.deepEqual((await handed(clip, "setHeadline")).at(-1), { enabled: true, durationMs: 10_000, timeChosen: true });
  await clip.change({ session: { headline: { ...headline, durationMs: 7_000 } } });
  assert.deepEqual(await choices(page), ["แค่ช่วงแรก", "20 วินาทีแรก", "ไม่ใส่พาดหัว"]);
  assert.equal(await now(page, "headline"), "");
  // Over two minutes the first part is the 20 seconds: one choice for one thing.
  await clip.change({ session: { durationMs: 200_000, headline: { ...headline, durationMs: 20_000 } } });
  assert.deepEqual(await choices(page), ["20 วินาทีแรก *", "ไม่ใส่พาดหัว"]);
  await clip.change({ session: { durationMs: 20_000, headline: { ...headline, enabled: false } } });
  assert.deepEqual(await choices(page), ["แค่ช่วงแรก", "ตลอดคลิป", "ไม่ใส่พาดหัว *"]);
  assert.equal(await now(page, "headline"), "ไม่ใส่");
});

// ── โลโก้ ──────────────────────────────────────────────────────────────────

const PNG = path.join(tmpdir(), "clip-tools-logo.png");
writeFileSync(PNG, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));

state("โลโก้: choose a picture, a side, and take it off", "ready", "logo", async (clip) => {
  const { page } = clip;
  assert.deepEqual(await heads(page), ["โลโก้ของคุณ"]);
  assert.deepEqual(await said(page, ".ed-panel label"), ["เลือกรูปโลโก้"]);
  assert.deepEqual(await choices(page), []);
  assert.equal(await now(page, "logo"), "ยังไม่ใส่");
  assert.equal(await page.$eval(".ed-panel input[type=file]", (node) => (node as HTMLInputElement).accept), "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp");

  const field = await page.$(".ed-panel input[type=file]");
  await (field as never as { uploadFile: (file: string) => Promise<void> }).uploadFile(PNG);
  await page.waitForSelector(".ed-panel input[type=radio]", { timeout: PATIENCE_MS });
  await land(page);
  assert.deepEqual(await handed(clip, "uploadLogo"), [path.basename(PNG)]);
  assert.deepEqual(await heads(page), ["โลโก้ของคุณ", "วางไว้ด้านไหน"]);
  assert.deepEqual(await choices(page), ["ซ้าย", "ขวา *"]);
  assert.equal(await now(page, "logo"), "ด้านขวา");
  await pick(page, "ซ้าย");
  assert.deepEqual(await handed(clip, "setLogo"), [{ enabled: true, assetId: "new-logo", position: "top-left", sizePct: 18, opacity: 1 }]);
  assert.equal(await now(page, "logo"), "ด้านซ้าย");

  const off = await page.$$(".ed-panel button");
  assert.deepEqual(await said(page, ".ed-panel button"), ["เอาโลโก้ออก"]);
  await off[0].click();
  await land(page);
  assert.deepEqual((await handed(clip, "setLogo")).at(-1), null);
  assert.equal(await now(page, "logo"), "ยังไม่ใส่");
  assert.match(await focused(page), /type="file"/, "the focus is not lost with the button");
});

state("โลโก้: while it is saved, and when it could not be", "withLogo", "logo", async (clip) => {
  const { page } = clip;
  assert.deepEqual(await choices(page), ["ซ้าย", "ขวา *"]);
  const file = (await clip.now()).session.logoFile;
  await clip.change({ session: { logoFile: { ...file, saving: true } } });
  assert.deepEqual(await said(page, ".ed-panel [role=status]"), ["กำลังอัปโหลด…"]);
  assert.equal(await page.$eval(".ed-panel input[type=file]", (node) => (node as HTMLInputElement).disabled), true);
  await clip.change({ session: { logoFile: { ...file, saving: false, error: "อัปโหลดโลโก้ไม่สำเร็จ" } } });
  assert.deepEqual(await said(page, ".ed-panel [role=alert]"), ["อัปโหลดโลโก้ไม่สำเร็จ"]);
  // A position the person did not get from these two is shown as it is.
  await clip.change({ session: { logo: { enabled: true, assetId: "sample-logo", position: "bottom-right", sizePct: 18, opacity: .9 } } });
  assert.deepEqual(await choices(page), ["ซ้าย", "ขวา"]);
  assert.equal(await now(page, "logo"), "");
});

state("โลโก้: the sides stay where they are while a picture is saved and loaded", "withLogo", "logo", async (clip) => {
  const { page } = clip;
  const file = (await clip.now()).session.logoFile;
  const side = () => page.$eval(".ed-panel .tl-seg", (node) => { const { top, left } = node.getBoundingClientRect(); return [top, left]; });
  for (const [width, height] of [PC, PHONE, LOW_PHONE]) {
    await page.setViewport({ width, height });
    await clip.change({ session: { logoFile: file } });
    const still = await side();
    // The picture is on the clip already and is only asked for again: nothing to wait for.
    await clip.change({ session: { logoFile: { ...file, loading: true } } });
    assert.deepEqual([await said(page, ".ed-panel [role=status]"), await said(page, ".ed-panel label.tl-file"), await side()], [[], ["เลือกรูปโลโก้"], still], `on the clip, ${width}x${height}`);
    for (const [now, words] of [[{ saving: true }, "กำลังอัปโหลด…"], [{ loading: true, asset: null }, "กำลังโหลดโลโก้…"]] as const) {
      await clip.change({ session: { logoFile: { ...file, ...now } } });
      assert.deepEqual([await said(page, ".ed-panel [role=status]"), await side()], [[words], still], `${words} ${width}x${height}`);
    }
  }
});

state("โลโก้: without the right to it", "free", "logo", async (clip) => {
  const { page } = clip;
  assert.equal(await page.$eval(".ed-panel", (node) => (node as HTMLElement).innerText.replace(/\s+/g, " ").trim()), "โลโก้ใช้ได้ในแผน Pro ดูแพ็กเกจ");
  assert.equal(await page.$eval(".ed-panel a", (link) => link.getAttribute("href")), "/pricing");
  assert.equal(await page.$(".ed-panel input"), null);
  await clip.change({ session: { logo: { enabled: true, assetId: "sample-logo", position: "top-right", sizePct: 18, opacity: .9 } } });
  assert.deepEqual(await said(page, ".ed-panel button"), ["เอาโลโก้ออก"], "what is on the clip can still be taken off");
  await press(page, ".ed-panel button");
  assert.deepEqual(await handed(clip, "setLogo"), [null]);
  assert.match(await focused(page), /href="\/pricing"/);
});

// ── เพลง ───────────────────────────────────────────────────────────────────

state("เพลง: the four volumes, and the list to listen to", "ready", "music", async (clip) => {
  const { page } = clip;
  assert.deepEqual(await heads(page), ["เพลงคลอ"]);
  assert.deepEqual(await choices(page), ["ไม่ใส่เพลง", "เบาๆ", "พอดี *", "ดังชัด"]);
  assert.equal(await now(page, "music"), "พอดี");
  for (const [word, patch] of [["ดังชัด", { volume: .25 }], ["เบาๆ", { volume: .06 }], ["พอดี", { volume: .12 }]] as const) {
    const before = (await handed(clip, "setMusic")).length;
    await pick(page, word);
    assert.deepEqual(await handed(clip, "setMusic", before), [patch], word);
    assert.equal(await now(page, "music"), word);
  }

  await page.waitForSelector(".ed-panel button[aria-expanded]", { timeout: PATIENCE_MS });
  assert.deepEqual(await said(page, ".ed-panel button[aria-expanded]"), ["เปลี่ยนเพลง"]);
  await press(page, ".ed-panel button[aria-expanded]");
  assert.deepEqual((await choices(page)).slice(4), ["เช้าวันใหม่ *", "สบายๆ", "เพลงของฉัน"]);
  // Listening is not choosing.
  await press(page, `[aria-label="ฟังเพลง สบายๆ"]`);
  assert.equal(await page.$eval(`[aria-label="ฟังเพลง สบายๆ"]`, (node) => node.getAttribute("aria-pressed")), "true");
  assert.deepEqual((await handed(clip, "setMusic")).length, 3);
  await shoot(page, "tool-music-list");
  const before = (await handed(clip, "setMusic")).length;
  await pick(page, "เพลงของฉัน");
  assert.deepEqual(await handed(clip, "setMusic", before), [{ track: "/api/music/mine.mp3" }]);
  assert.deepEqual((await choices(page)).slice(4), ["เช้าวันใหม่", "สบายๆ", "เพลงของฉัน *"]);
  // Closing the list stops the listening.
  await press(page, ".ed-panel button[aria-expanded]");
  assert.equal((await choices(page)).length, 4);

  await pick(page, "ไม่ใส่เพลง");
  assert.deepEqual((await handed(clip, "setMusic")).at(-1), { track: null });
  // Without a track a volume would change nothing: the three cannot be pressed.
  assert.deepEqual(await choices(page), ["ไม่ใส่เพลง *", "เบาๆ (shut)", "พอดี (shut)", "ดังชัด (shut)"]);
  assert.equal(await now(page, "music"), "ไม่ใส่");
});

/** Names as the library has them. */
const LONG = ["Classical-Ambient-Cinematic", "Soul-Groovy-Hopeful", "Pop-Happy-Groovy", "Pop-Funk-Happy-Upbeat", "Lo-Fi"];
state("เพลง: long names of the library stand apart, on two lines at most, and are said whole", "ready", "music", async (clip) => {
  const { page } = clip;
  for (const [width, height] of [...CLIP_SIZES, [1690, 1310]]) {
    await page.setViewport({ width, height });
    await land(page);
    if (!await page.$(".ed-panel")) await press(page, "[data-tool=music]");
    await page.waitForSelector(".ed-panel button[aria-expanded]", { timeout: PATIENCE_MS });
    if (!await page.$(".ed-panel button[aria-expanded=true]")) await press(page, ".ed-panel button[aria-expanded]");
    await land(page);
    const rows = await page.$$eval(".ed-panel .cr-sh-opt", (all) => all.map((row, at) => {
      const words = row.querySelector("label span")!;
      const { height: tall, bottom } = words.getBoundingClientRect();
      const next = all[at + 1];
      return {
        said: words.textContent, whole: row.querySelector("[title]")?.getAttribute("title"),
        lines: Math.round(tall / parseFloat(getComputedStyle(words).lineHeight)),
        apart: !next || (next.querySelector("label span")!.getBoundingClientRect().top - bottom >= 8 && parseFloat(getComputedStyle(next).borderTopWidth) >= 1),
        inside: words.scrollWidth <= words.clientWidth + 1,
      };
    }));
    await shoot(page, "tool-music-names");
    assert.deepEqual(rows.map(({ said, whole }) => [said, whole]), LONG.map((name) => [name.replaceAll("-", " "), name]));
    assert.deepEqual(rows.filter(({ lines, apart, inside }) => lines > 2 || lines < 1 || !apart || !inside), [], `${width}x${height}`);
  }
  const before = (await handed(clip, "setMusic")).length;
  await pick(page, "Pop Happy Groovy");
  assert.deepEqual(await handed(clip, "setMusic", before), [{ track: "/music/2.mp3" }]);
}, { answer: ({ path: asked }) => asked === "/api/music" ? { body: { tracks: LONG.map((title, at) => ({ filename: `${at}.mp3`, title })), userTracks: [] } } : null });

state("เพลง: another volume, a music of the clip's own, and no list", "otherSettings", "music", async (clip) => {
  const { page } = clip;
  assert.deepEqual(await choices(page), ["ไม่ใส่เพลง", "เบาๆ", "พอดี", "ดังชัด"]);
  assert.equal(await now(page, "music"), "");
  // The clip has a music of its own that is no file of the library: it plays, and none of the choices says so.
  await clip.change({ session: { music: { value: { track: null, volume: .12, ducking: true }, changed: false, baseHasMusic: true } } });
  assert.deepEqual(await choices(page), ["ไม่ใส่เพลง", "เบาๆ (shut)", "พอดี (shut)", "ดังชัด (shut)"]);
  assert.equal(await now(page, "music"), "");
  assert.equal(await page.$(".ed-panel button[aria-expanded]"), null, "nothing to open");
  assert.deepEqual(await handed(clip, "setMusic"), []);
}, { answer: ({ path: asked }) => asked === "/api/music" ? { body: { tracks: [], userTracks: [] } } : null });

state("เพลง: a clip whose voice is no file of its own", "ownUpload", "music", async (clip) => {
  const { page, requests } = clip;
  assert.equal(await page.$eval(".ed-panel", (node) => (node as HTMLElement).innerText.trim()), "คลิปนี้เปลี่ยนเพลงไม่ได้");
  assert.equal(await page.$(".ed-panel input, .ed-panel button"), null);
  assert.equal(await now(page, "music"), "");
  assert.equal(requests.filter((one) => one.path === "/api/music").length, 0);
});

state("a tool cannot be used while the page is not ready", "puttingPicturesIn", "subtitle", async (clip) => {
  assert.equal(await clip.page.$$eval(".ed-panel input:not(:disabled)", (all) => all.length), 0);
});

// ── How the open panels measure ────────────────────────────────────────────

/** The words over the film are the clip's own. */
const skip = ".cl-layers";
const AWAY = "[data-away]";
/** `again`: brings back what is open. Going through the page with Tab reaches the words of a line, and that closes it. */
async function measured(page: Page, name: string, again: () => Promise<void>) {
  for (const [width, height] of CLIP_SIZES) {
    await page.setViewport({ width, height });
    await land(page);
    await again();
    const phone = width <= 760;
    await shoot(page, name);
    assert.equal(await inView(page, ".ed-scr"), "", `the clip stays in view at ${width}x${height}`);
    if (phone) assert.equal(await inView(page, ".ed-done"), "");
    // Colours and the order of the keyboard are the same in the two sizes of a computer and in those of a phone.
    const whole = height === PC[1] || height === LOW_PHONE[1];
    const colors = () => contrast(page, `${skip}, ${AWAY}, :disabled, :disabled + *`);
    const found = await withoutMore(page, async () => ({
      first: await firstScreen(page, !phone),
      sideways: await sidewaysScroll(page),
      targets: await targets(page, skip),
      lettering: await lettering(page, skip),
      contrast: whole ? await colors() : [],
      focus: whole ? (await focusOrder(page, skip)).problems : [],
    }));
    assert.deepEqual(wrong(found), {}, `${name} at ${width}x${height}`);
    // A tall panel can put the lower tools behind the download bar. Read them after scrolling.
    if (!phone && whole) {
      await again();
      if (!await page.$eval(".ed-tools", (box) => box.scrollHeight > box.clientHeight)) continue;
      await page.$eval(".ed-tool:last-of-type", (tool) => tool.scrollIntoView({ block: "center", behavior: "instant" }));
      await land(page);
      assert.equal(await inView(page, ".ed-tool:last-of-type"), "", `last tool in ${name}`);
      assert.deepEqual(await withoutMore(page, colors), [], `scrolled tools in ${name}`);
    }
  }
}
const reopen = (page: Page, tool: string) => async () => { if (!await page.$(".ed-panel")) await press(page, `[data-tool=${tool}]`); };
const measuredTool = (name: string, sample: ClipSampleName, tool: string, picture = `tool-${tool}`) =>
  state(`measured: ${name}`, sample, tool, async ({ page }) => measured(page, picture, reopen(page, tool)));

for (const tool of ["subtitle", "headline", "music"]) measuredTool(tool, "ready", tool);
measuredTool("logo, with one on the clip", "withLogo", "logo");
measuredTool("logo, none yet", "ready", "logo", "tool-logo-none");
measuredTool("logo without the right", "free", "logo", "tool-logo-plan");
measuredTool("music without a voice file", "ownUpload", "music", "tool-music-cannot");
measuredTool("subtitle with a look of the clip's own", "otherSettings", "subtitle", "tool-subtitle-made");
// The longest words of the choices of a headline.
state("measured: headline of a long clip", "ready", "headline", async ({ page }) => measured(page, "tool-headline-long", reopen(page, "headline")), { session: { durationMs: 60_000 } });
state("measured: the listening list", "ready", "music", async ({ page }) => {
  await measured(page, "tool-music-open", async () => {
    await reopen(page, "music")();
    await page.waitForSelector(".ed-panel button[aria-expanded]", { timeout: PATIENCE_MS });
    if (!await page.$(".ed-panel button[aria-expanded=true]")) await press(page, ".ed-panel button[aria-expanded]");
  });
});
state("phone: the headline is written with the keyboard up and the clip stays in view", "ready", "headline", async (clip) => {
  const { page } = clip;
  await page.click(".ed-panel textarea");
  // The keyboard of a phone: the page keeps its height, the part that is seen does not.
  await page.evaluate(() => {
    const seen = window.visualViewport!;
    Object.defineProperty(seen, "height", { configurable: true, value: 370 });
    seen.dispatchEvent(new Event("resize"));
  });
  await land(page);
  await shoot(page, "tool-headline-keyboard");
  for (const what of [".ed-scr", ".ed-panel textarea", ".ed-done"]) assert.equal(await inView(page, what), "", what);
  await page.keyboard.type("ก");
  assert.equal((await handed(clip, "setHeadline")).length, 1);
}, { size: LOW_PHONE });
state("the focus ring is seen on a choice reached with the keyboard", "ready", "subtitle", async ({ page }) => {
  for (const [width, height] of [PC, PHONE]) {
    await page.setViewport({ width, height });
    await land(page);
    await page.focus(".ed-panel input[type=radio]:checked");
    await page.keyboard.press("ArrowRight");
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement!.closest("label")!).outlineStyle), "none", `at ${width}`);
    await shoot(page, "tool-focus");
  }
});

await harness.finish();
