/**
 * The finished-clip page in a real browser, on the sample clips: every state in four sizes, its exact words, playing,
 * jumping, sound, the name, and that the focus and the dots behave. The parts of other files (the file with its button,
 * the offer) are plain stand-ins here; `verify-clip-file.ts` and the check of the offer look at the real ones.
 *
 * CLIP_SHOTS=<dir> says where the pictures go, CLIP_ONLY=<words> which checks run.
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { CLIP_SIZES, everySize, firstScreen, land, measure, openHarness, shoot, wind, type OpenOptions } from "./clip-browser-harness.mts";
import type { ClipSampleName } from "./fixtures/clip-session";

const PHONE = [390, 844] as const;
/** Words and pictures of the clip itself: they are checked with the editor. */
const CLIP = ".cl-layers";

const harness = await openHarness({
  frame: true,
  // The faces of the subtitles are Google's and are fetched by the browser: no net in this check.
  stubs: { "@/components/subtitle-fonts": "export const SubtitleFonts = () => null;" },
  view: `
    import { ClipOpening, ClipPage } from "./src/components/clip/clip-page";
    import { clipDay } from "./src/components/clip/clip-props";
    import { GoButton } from "./src/components/create/kit";

    /** What the plan's table says about the file, as plain as it can be: the size of the real one, not its look. */
    const FAILED = { bold: "ทำไฟล์ไม่ได้ ลองอีกครั้งนะ", rest: "คลิปยังอยู่ครบ", main: "ลองอีกครั้ง", icon: "again" };
    const WORDS = {
      ready: { main: "ดาวน์โหลดคลิป", icon: "down" },
      pictures: { bold: "กำลังใส่ภาพใหม่ก่อน ใช้เวลาไม่กี่นาที", rest: "เปิดหน้านี้ค้างไว้" },
      making: { bold: "ปกติไม่ถึงนาที เสร็จแล้วเริ่มดาวน์โหลดให้เอง", rest: "ปิดหน้านี้ได้ ไฟล์พร้อมแล้วเราบอก" },
      started: { rest: "เสร็จแล้วหาได้ในโฟลเดอร์ดาวน์โหลด", main: "ทำคลิปถัดไป", icon: "plus" },
      failed: { rest: FAILED.rest, main: FAILED.main, icon: FAILED.icon },
      refused: { main: FAILED.main, icon: FAILED.icon },
      changed_elsewhere: { bold: "คลิปนี้ถูกแก้จากที่อื่น", rest: "โหลดอันล่าสุดให้แล้ว ดูแล้วกดอีกครั้ง", main: "ดาวน์โหลดคลิป", icon: "down" },
      empty_row: { bold: "มีประโยคที่ยังว่างอยู่", rest: "ใส่ข้อความก่อนดาวน์โหลด", main: "แก้คลิป", icon: "pen" },
      too_many: { bold: "ทำพร้อมกันได้ 3 งาน", rest: "รอให้เสร็จสักงานก่อน", main: "ดาวน์โหลดคลิป", icon: "down" },
      not_in_plan: { main: "ดูแพ็กเกจ" },
    };
    const FileStatus = ({ file, surface, keepUntil, offline, onFixRow, beside }) => {
      const words = WORDS[file.state];
      if (!words) return null;
      const phone = surface === "finished_mobile";
      const paper = phone ? { background: "var(--pk-paper)", padding: "0 18px 10px" } : {};
      return (
        <div data-file={file.state} data-surface={surface} data-keep={keepUntil ?? ""} data-offline={offline}>
          {(words.bold || words.rest || file.message) && (
            <p role="status" style={{ margin: 0, fontSize: phone ? 18 : 20, lineHeight: 1.5, ...paper }}>
              {file.state === "making" && file.percent && <b style={{ display: "block" }}>กำลังเตรียมไฟล์ {file.percent}%</b>}
              <b style={{ display: "block" }}>{file.message ?? words.bold}</b>{!file.message && words.rest}
            </p>
          )}
          {words.main && (
            <div style={{ padding: phone ? "14px 16px 14px 22px" : "22px 0 0" }}>
              <GoButton
                icon={words.icon} style={phone ? { width: "100%", minHeight: 56, fontSize: 30 } : { fontSize: "max(30px, calc(49 * var(--pk-u)))" }}
                onClick={() => file.state === "empty_row" ? onFixRow(file.rowIndex) : file.press()}
              >{words.main}</GoButton>
            </div>
          )}
          {file.state === "ready" && keepUntil && <p style={{ margin: "18px 0 0", padding: phone ? "0 18px" : 0, fontSize: phone ? 17 : 20 }}>เก็บไว้ให้ถึง {clipDay(keepUntil)}</p>}
          {file.state === "started" && <div className="cf-two" style={{ display: "flex", gap: 16, padding: phone ? "0 16px 0 18px" : "8px 0 0" }}><button type="button" className="pk-lk" onClick={file.again}>ดาวน์โหลดอีกครั้ง</button>{beside}</div>}
        </div>
      );
    };
    const OfferStrip = ({ page }) => window.__noOffer ? null
      : <div data-offer={page} style={{ minHeight: 150, padding: 20, background: "#ffd400", fontSize: 20 }}>ราคาผู้ก่อตั้ง</div>;

    const parts = { FileStatus, OfferStrip };
    const View = ({ session, file, phone, props }) => props.opening ? <ClipOpening />
      : <ClipPage session={session} file={file} surface={phone ? "finished_mobile" : "finished_desktop"} parts={parts} />;
  `,
});
const { open, check, finish } = harness;

// ── Looking at the page ────────────────────────────────────────────────────

/** Without spaces: a sentence can be cut into parts and lines anywhere. */
const tight = (text: string) => text.replace(/\s+/g, "");
/** All words the page shows, the headline by its name for readers. */
const words = async (page: Page) => tight(await page.evaluate((clip) =>
  [document.querySelector("h1")?.getAttribute("aria-label"), ...window.__look.texts(clip).map(({ content }) => content)].join("\n"), CLIP));
const press = async (page: Page, name: string, within = "[data-clip-page]") => {
  const found = await page.evaluateHandle(([wanted, root]) => [...document.querySelectorAll<HTMLElement>(`${root} :is(button, a)`)]
    .find((node) => (node.getAttribute("aria-label") ?? node.innerText).replace(/\s+/g, " ").trim() === wanted) ?? null, [name, within]);
  const node = found.asElement();
  assert.ok(node, `"${name}" is on the page`);
  await (node as import("puppeteer").ElementHandle<HTMLElement>).evaluate((one) => one.click());
  await land(page);
};
const film = (page: Page) => page.evaluate(() => {
  const video = document.querySelector("video")!;
  return { at: video.currentTime, paused: video.paused, muted: video.muted, loop: video.loop, src: video.getAttribute("src") };
});
const rowsShown = (page: Page) => page.evaluate(() => window.__look.within(".cl-rows > div")
  .map((row) => `${row.classList.contains("on") ? "* " : ""}${row.querySelector("small")!.textContent} ${row.querySelector("button span")!.textContent}`));
const links = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>(":is(.cl-row, .cf-two) a")].map((link) => `${link.innerText.trim()} ${link.getAttribute("href")}`));
const EDIT = "แก้คลิป /clip/sample-clip/edit";
const NEXT = "ทำคลิปถัดไป /dashboard";

// ── Every state: its words, its buttons, four sizes ────────────────────────

type State = {
  sample: ClipSampleName;
  /** The headline, and more words that must be there. */
  say: string[];
  /** Words that must not. */
  never?: string[];
  /** The film stands here (3 seconds, when it is not said). */
  at?: number;
  main: boolean;
  links: string[];
  rows?: false;
  /** Built like another state, with other words: everything is measured in the widest and the lowest window only. */
  twin?: true;
  options?: OpenOptions;
};
const READY = "เย้! คลิปพร้อมแล้ว";
const STATES: State[] = [
  { sample: "ready", say: [READY, "ดาวน์โหลดคลิป", "เก็บไว้ให้ถึง 26 ธ.ค."], main: true, links: [EDIT, NEXT] },
  { sample: "picturesFirst", twin: true, say: ["กำลังเตรียมไฟล์ให้คุณ", "กำลังใส่ภาพใหม่ก่อน"], never: [READY], main: false, links: [], rows: false },
  { sample: "makingFile", say: ["กำลังเตรียมไฟล์ให้คุณ", "40%"], never: [READY], main: false, links: [], rows: false },
  { sample: "makingFileNoNumber", twin: true, say: ["กำลังเตรียมไฟล์ให้คุณ"], never: ["%"], main: false, links: [], rows: false },
  { sample: "started", say: ["เริ่มดาวน์โหลดแล้ว", "ราคาผู้ก่อตั้ง", "ดาวน์โหลดอีกครั้ง"], never: ["อยู่ในเครื่อง"], main: true, links: [EDIT], rows: false },
  { sample: "failed", say: ["ทำไฟล์ไม่ได้ ลองอีกครั้งนะ"], never: [READY], main: true, links: [EDIT, NEXT] },
  { sample: "refused", twin: true, say: ["ทำไฟล์ไม่ได้ ลองอีกครั้งนะ", "ไม่พบวิดีโอต้นฉบับ"], main: true, links: [EDIT, NEXT] },
  { sample: "changedElsewhere", say: [READY, "คลิปนี้ถูกแก้จากที่อื่น"], main: true, links: [EDIT, NEXT] },
  { sample: "emptyRow", say: [READY, "มีประโยคที่ยังว่างอยู่", "ไม่มีคำพูด"], at: 10_000, main: true, links: [NEXT] },
  { sample: "threeAtOnce", twin: true, say: [READY, "ทำพร้อมกันได้ 3 งาน"], main: true, links: [EDIT, NEXT] },
  { sample: "notInPlan", say: [READY, "ดูแพ็กเกจ"], main: true, links: [EDIT, NEXT] },
  { sample: "loading", say: ["กำลังเปิดคลิป"], main: false, links: [], rows: false },
  { sample: "onlyTheFile", say: [READY, "ดาวน์โหลดคลิป", "แก้คลิปนี้ไม่ได้แล้ว ยังโหลดไฟล์ล่าสุดได้ถึง 26 ธ.ค."], never: ["เก็บไว้ให้ถึง"], main: true, links: [NEXT], rows: false },
  { sample: "gone", say: ["ภาพและไฟล์ของคลิปนี้หมดเวลาเก็บแล้ว", "สคริปต์ยังอยู่ ทำใหม่ได้", "ทำคลิปนี้ใหม่"], main: true, links: [], rows: false },
  { sample: "goneOwnUpload", twin: true, say: ["ไฟล์ของคลิปนี้หมดเวลาเก็บแล้ว", "อัปโหลดไฟล์เดิมอีกครั้งเพื่อทำใหม่ได้", "อัปโหลดอีกครั้ง"], never: ["สคริปต์", "ภาพและ"], main: true, links: [], rows: false },
  { sample: "notFound", say: ["ไม่พบคลิปนี้", "ไปที่คลิปของฉัน"], main: true, links: [], rows: false },
  { sample: "couldNotLoad", twin: true, say: ["เปิดคลิปไม่ได้ตอนนี้", "ลองอีกครั้ง"], main: true, links: [], rows: false },
  { sample: "subtitleNote", say: [READY, "ซับบางช่วงยังใช้เวลาโดยประมาณ"], main: true, links: [EDIT, NEXT] },
  { sample: "newerSubtitlesHere", say: [READY, "พบการแก้ไขซับที่ยังไม่ได้ส่งออก", "กู้คืนข้อความและสไตล์ซับที่แก้ค้างไว้ได้", "กู้คืนการแก้ไข", "ทิ้งฉบับร่าง"], main: true, links: [EDIT, NEXT] },
  { sample: "planRunsOut", say: [READY, "ต่อสิทธิ์ต่อเนื่อง"], main: true, links: [EDIT, NEXT] },
  { sample: "longName", twin: true, say: [READY], main: true, links: [EDIT, NEXT] },
];
for (const { sample, say, never = [], at = 3_000, main, links: wanted, rows, twin, options } of STATES) {
  check(`${sample}: words, buttons, four sizes`, async () => {
    const { page, change, close } = await open(sample, options);
    if (await page.$("video")) {
      await wind(page, at);
      await change({ session: { player: { timeMs: at } } });
    }
    const all = await words(page);
    for (const one of say) assert.ok(all.includes(tight(one)), `"${one}" is there, not only: ${all}`);
    for (const one of never) assert.ok(!all.includes(tight(one)), `"${one}" is not there: ${all}`);
    assert.deepEqual(await links(page), wanted);
    assert.equal((await rowsShown(page)).length, rows === false ? 0 : 3, "rows");
    if (!twin) await everySize(page, sample, { main, skip: CLIP });
    else for (const [place, [width, height]] of CLIP_SIZES.entries()) {
      await page.setViewport({ width, height });
      await shoot(page, sample);
      const wrong = place % 3 ? await firstScreen(page, main) : await measure(page, { main, skip: CLIP });
      assert.deepEqual(wrong, place % 3 ? [] : {}, `${sample} at ${width}x${height}`);
    }
    await close();
  });
}

check("the big lettering has its room in every state, no mark of it is cut off under the bar", async () => {
  const found: string[] = [];
  for (const sample of ["gone", "goneOwnUpload", "ready", "makingFile", "started", "failed", "loading", "notFound", "couldNotLoad"] as const) {
    const { page, close } = await open(sample);
    for (const [width, height] of [...CLIP_SIZES, ...sample.startsWith("gone") ? [[1690, 1310], [2560, 1300], [1280, 590]] : []]) {
      await page.setViewport({ width, height });
      await shoot(page, `lettering-${sample}`);
      const [x, y, wide] = await page.evaluate(() => {
        const { left, width: all } = document.querySelector(".cl-head")!.getBoundingClientRect();
        return [Math.max(0, left), Math.ceil(document.querySelector(".cl-view")!.getBoundingClientRect().top), all].map(Math.round);
      });
      // The first two lines of pixels under the bar: only the red ground, nothing of a letter.
      const whole = await page.screenshot({ encoding: "base64" });
      const cut = await page.evaluate(async (data, ...strip) => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const paper = new OffscreenCanvas(picture.width, picture.height).getContext("2d")!;
        paper.drawImage(picture, 0, 0);
        const { data: dots } = paper.getImageData(...strip);
        return Array.from({ length: dots.length / 4 }, (_, at) => dots.slice(at * 4, at * 4 + 3)).filter(([r, g, b]) => Math.abs(r - 255) + Math.abs(g - 62) + Math.abs(b - 32) > 90).length;
      }, whole, x, y, Math.min(wide, width - x), 2);
      if (cut) found.push(`${sample} at ${width}x${height}: ${cut} dots of the lettering stand at the edge`);
    }
    await close();
  }
  assert.deepEqual(found, []);
});

// ── Playing ────────────────────────────────────────────────────────────────

const PLAYS = () => !document.querySelector("video")!.paused && document.querySelector("video")!.currentTime > 0;

check("the clip plays by itself without sound, and stands still for who wants no movement", async () => {
  const { page, close } = await open("ready", { moving: true });
  await page.waitForFunction(PLAYS);
  assert.deepEqual([(await film(page)).muted, (await film(page)).loop], [true, true]);
  assert.equal(await page.$eval(".cl-pl", (button) => button.getAttribute("aria-label")), "หยุดชั่วคราว");
  assert.equal(await page.$(".cl-big"), null, "no big play button over a clip that plays");
  // The bar and the time go along, without the page being drawn for it.
  await page.waitForFunction(() => Number(document.querySelector<HTMLInputElement>(".cl-bar")!.value) > 20 && document.querySelector(".cl-time")!.textContent!.endsWith("/ 0:19"));
  await press(page, "หยุดชั่วคราว");
  assert.equal((await film(page)).paused, true);
  await close();

  const calm = await open("ready");
  assert.deepEqual([(await film(calm.page)).paused, (await film(calm.page)).at], [true, 0]);
  const moves = await calm.page.evaluate(() => document.getAnimations().filter((one) => one.playState === "running" && (one.effect as KeyframeEffect).target?.closest("[data-clip-page]")).length);
  assert.equal(moves, 0, "nothing moves");
  const man = () => calm.page.$eval(".cl-man", (node) => node.innerHTML);
  const before = await man();
  await land(calm.page);
  assert.equal(await man(), before, "he stands still");
  await calm.page.evaluate(() => document.querySelector<HTMLElement>(".cl-tap")!.click());
  await calm.page.waitForFunction(PLAYS);
  await calm.close();
});

check("a row is pressed: the clip jumps there, plays and can be heard; the pen beside it opens the edit page at that row", async () => {
  const { page, calls, now, close } = await open("ready");
  const { session } = await now();
  const second = session.rows[1];
  await page.evaluate(() => document.querySelectorAll<HTMLElement>(".cl-rows button")[1].click());
  await page.waitForFunction(PLAYS);
  assert.ok((await film(page)).at * 1_000 >= second.startMs, "it starts with this row");
  assert.deepEqual(await calls("player.togglePreviewMute"), [["player.togglePreviewMute"]], "the sound is on");
  await page.waitForFunction((words) => document.querySelector(".cl-rows .on button span")?.textContent === words, {}, second.text);
  assert.deepEqual(await page.$$eval(".cl-rows a", (pens) => pens.map((pen) => pen.getAttribute("href"))),
    session.rows.slice(0, 3).map(({ startMs }) => `/clip/sample-clip/edit${startMs ? `?t=${startMs / 1_000}` : ""}`));
  assert.deepEqual(await page.$$eval(".cl-rows a", (pens) => pens.map((pen) => pen.getAttribute("aria-label"))),
    session.rows.slice(0, 3).map(({ text }) => `แก้ข้อความ: ${text}`));
  // The same press again leaves the sound on.
  await page.evaluate(() => document.querySelectorAll<HTMLElement>(".cl-rows button")[0].click());
  assert.equal((await calls("player.togglePreviewMute")).length, 1);
  await close();
});

check("the sound button: heard from the beginning, then off again; the bar leads through the clip", async () => {
  const { page, calls, now, close } = await open("ready");
  await wind(page, 5_000);
  await press(page, "เปิดเสียง");
  await page.waitForFunction(PLAYS);
  assert.ok((await film(page)).at < 4, "from the beginning");
  await press(page, "ปิดเสียง");
  assert.equal((await calls("player.togglePreviewMute")).length, 2);
  assert.equal((await now()).session.player.previewMuted, true);
  await page.evaluate(() => document.querySelector("video")!.pause());

  await page.focus(".cl-bar");
  await page.keyboard.press("End");
  const end = await film(page);
  assert.ok(end.at > 18, `the end of the clip, not ${end.at}`);
  await page.keyboard.press("Home");
  assert.equal((await film(page)).at, 0);
  const box = (await (await page.$(".cl-bar"))!.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const { at } = await film(page);
  assert.ok(at > 8.5 && at < 10.2, `the middle, not ${at}`);
  await page.waitForFunction(() => document.querySelector(".cl-time")!.textContent === "0:09 / 0:19");
  assert.equal(await page.$eval(".cl-bar", (bar) => bar.getAttribute("aria-valuetext")), "0:09 / 0:19");
  await close();
});

check("the list with the keyboard: the rows stay under the focus while the clip goes on", async () => {
  const { page, change, close } = await open("ready");
  const first = (await rowsShown(page))[0].replace("* ", "");
  await page.focus(".cl-row a:last-child");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement!.matches(".cl-rows button")), true);
  await change({ session: { player: { timeMs: 17_000 } } });
  assert.equal((await rowsShown(page))[0].replace("* ", ""), first);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await land(page);
  assert.ok((await rowsShown(page)).at(-1)!.startsWith("* "), "without the focus the list follows the clip");
  await close();
});

check("a picture that waits, a presenter and a logo are on the clip; the last file has all of it already", async () => {
  const layers = (page: Page) => page.$eval(".cl-film", (box) => ({
    layers: box.querySelectorAll(".cl-layers").length,
    pictures: [...box.querySelectorAll<HTMLElement>(".cl-layers :is(img, video)")].map((one) => one.getAttribute("src")),
  }));
  const plain = await open("ready");
  assert.deepEqual(await layers(plain.page), { layers: 1, pictures: [] });
  await plain.close();

  const waits = await open("pictureWaits");
  const { windows } = (await waits.now()).session;
  const changed = windows.find(({ edit }) => edit)!;
  await wind(waits.page, changed.startMs + 200);
  await waits.change({ session: { player: { timeMs: changed.startMs + 200 } } });
  const { pictures } = await layers(waits.page);
  assert.equal(pictures.length, 1, "the changed picture lies over the film");
  assert.ok(JSON.stringify(changed.edit).includes(pictures[0]!), `${pictures[0]} is the picture that waits`);
  await waits.close();

  const logo = await open("withLogo");
  assert.equal((await layers(logo.page)).pictures.length, 1);
  await logo.close();

  const file = await open("onlyTheFile");
  assert.deepEqual(await layers(file.page), { layers: 0, pictures: [] });
  await file.close();
});

// ── Its name ───────────────────────────────────────────────────────────────

check("the name: changed in place and saved once, empty goes back, at most 80 letters", async () => {
  const { page, calls, now, close } = await open("ready");
  const old = (await now()).session.name;
  const field = () => page.$eval(".cl-name input", (input) => (input as HTMLInputElement).value);
  const type = async (words: string, key?: "Enter" | "Escape") => {
    await page.focus(".cl-name input");
    await page.keyboard.press("Backspace");
    if (words) await page.keyboard.type(words);
    if (key) await page.keyboard.press(key);
    else await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await land(page);
  };
  await type("", "Enter");
  await type("   ");
  assert.deepEqual([await field(), await calls("setName")], [old, []], "empty: the old name, nothing saved");
  await type("  คลิปใหม่ ", "Enter");
  await type("คลิปใหม่", "Enter");
  assert.deepEqual([await field(), await calls("setName")], ["คลิปใหม่", [["setName", "คลิปใหม่"]]]);
  await type("ก".repeat(90));
  assert.equal((await calls("setName")).at(-1)![1], "ก".repeat(80));
  await close();
});

// ── What the buttons do ────────────────────────────────────────────────────

const address = (page: Page) => page.evaluate(() => location.pathname + location.search);

check("the main button of every state does what it says", async () => {
  const goes: [ClipSampleName, string, string][] = [
    ["gone", "ทำคลิปนี้ใหม่", "/dashboard?from=sample-clip"],
    ["goneOwnUpload", "อัปโหลดอีกครั้ง", "/video-editor"],
    ["notFound", "ไปที่คลิปของฉัน", "/videos"],
    ["onlyTheFile", "ทำคลิปถัดไป", "/dashboard"],
    ["ready", "แก้คลิป", "/clip/sample-clip/edit"],
  ];
  for (const [sample, button, to] of goes) {
    const { page, close } = await open(sample);
    await press(page, button);
    assert.equal(await address(page), to, sample);
    await close();
  }
  const again = await open("couldNotLoad");
  await press(again.page, "ลองอีกครั้ง");
  assert.equal((await again.calls("reload")).length, 1);
  await again.close();

  const empty = await open("emptyRow");
  const { session, file } = await empty.now();
  assert.ok(file.state === "empty_row");
  await press(empty.page, "แก้คลิป");
  assert.equal(await address(empty.page), `/clip/sample-clip/edit?t=${session.rows[file.rowIndex!].startMs / 1_000}`, "at the empty row");
  await empty.close();

  const file2 = await open("ready");
  await press(file2.page, "ดาวน์โหลดคลิป");
  assert.equal((await file2.calls("file.press")).length, 1);
  await file2.close();
});

check("newer subtitles in this browser: take them back or throw them away", async () => {
  const { page, calls, close } = await open("newerSubtitlesHere");
  await press(page, "กู้คืนการแก้ไข");
  await press(page, "ทิ้งฉบับร่าง");
  assert.deepEqual((await calls()).map(([name]) => name).filter((name) => String(name).startsWith("restore.")), ["restore.restore", "restore.discard"]);
  await close();
});

check("the file part is told until when the clip is kept; not when only the last file is left", async () => {
  const kept = (page: Page) => page.$eval("[data-file]", (part) => [part.getAttribute("data-surface"), Boolean(part.getAttribute("data-keep"))]);
  const { page, close } = await open("ready");
  assert.deepEqual(await kept(page), ["finished_desktop", true]);
  await close();
  const phone = await open("onlyTheFile", { size: PHONE });
  assert.deepEqual(await kept(phone.page), ["finished_mobile", false]);
  await phone.close();
});

check("the offer comes only when the file was handed over, and gives the words their place back", async () => {
  const { page, change, close } = await open("ready");
  assert.equal(await page.$("[data-offer]"), null);
  await change({ file: { state: "started", handedOver: true } });
  assert.equal(await page.$eval("[data-offer]", (offer) => offer.getAttribute("data-offer")), "finished");
  assert.equal((await rowsShown(page)).length, 0);
  await page.evaluate(() => { (window as unknown as { __noOffer: boolean }).__noOffer = true; });
  await change({});
  assert.equal((await rowsShown(page)).length, 3);
  await close();
});

// ── From one state to the next ─────────────────────────────────────────────

check("the clip goes on when the file is made, the window gets smaller or the state changes; each change is said once", async () => {
  const { page, change, close } = await open("ready");
  await page.evaluate(() => {
    document.querySelector("video")!.dataset.same = "yes";
    const said: string[] = (window as unknown as { __said: string[] }).__said = [];
    const line = document.querySelector("[data-clip-page] > [role=status]")!;
    new MutationObserver(() => said.push(line.textContent!)).observe(line, { childList: true, characterData: true, subtree: true });
  });
  await change({ file: { state: "making", percent: null } });
  await change({ file: { state: "making", percent: 40 } });
  await change({ file: { state: "started", handedOver: true } });
  for (const [width, height] of [PHONE, [390, 664], [1440, 900]] as const) { await page.setViewport({ width, height }); await land(page); }
  assert.equal(await page.$eval("video", (video) => video.dataset.same), "yes", "it is the same film, it was not started again");
  const said = () => page.evaluate(() => (window as unknown as { __said: string[] }).__said);
  assert.deepEqual(await said(), [], "what the file does is said by its own part");
  await change({ session: { status: "gone" } });
  assert.deepEqual(await said(), ["ภาพและไฟล์ของคลิปนี้หมดเวลาเก็บแล้ว"]);
  await close();
});

check("the focus is not lost when the button that had it goes", async () => {
  const at = (page: Page) => page.evaluate(() => document.activeElement!.getAttribute("aria-label") ?? (document.activeElement as HTMLElement).innerText.trim());
  const { page, change, close } = await open("ready");
  await page.focus(".pk-go");
  await change({ file: { state: "making", percent: null } });
  assert.equal(await at(page), "กำลังเตรียมไฟล์ให้คุณ", "no main button: the headline");
  await change({ file: { state: "failed" } });
  assert.equal(await at(page), "ทำไฟล์ไม่ได้ ลองอีกครั้งนะ", "and it stays there");
  await page.focus(".cl-row a");
  await change({ session: { status: "gone" } });
  assert.equal(await at(page), "ทำคลิปนี้ใหม่");
  await close();
  // Nobody is moved who was not there.
  const other = await open("ready");
  await other.change({ session: { status: "gone" } });
  assert.equal(await other.page.evaluate(() => document.activeElement === document.body), true);
  await other.close();
});

// ── The dots ───────────────────────────────────────────────────────────────

check("the dots fly only the first time this browser opens the clip", async () => {
  const dots = (page: Page) => page.$$eval(".cl-dots", (all) => all.length);
  const { page, change, close } = await open("ready");
  assert.equal(await dots(page), 1);
  await change({ file: { state: "making", percent: null } });
  assert.equal(await dots(page), 0, "not while the file is made");
  await change({ file: { state: "ready" } });
  assert.equal(await dots(page), 1, "still the same visit");
  const again = async () => { await page.reload({ waitUntil: "load" }); await page.waitForSelector("[data-clip-state=ready]"); await land(page); };
  await again();
  assert.equal(await dots(page), 0);
  await change({ session: { projectId: "another-clip" } });
  assert.equal(await dots(page), 1, "another clip");
  await change({ session: { projectId: "sample-clip", accountId: "another-account" } });
  assert.equal(await dots(page), 1, "another person");
  await close();
  // Who opened it before it was finished has not seen the finished clip.
  const early = await open("loading");
  assert.equal(await dots(early.page), 0);
  await early.change({ session: { status: "gone" } });
  assert.equal(await dots(early.page), 0);
  await early.close();
});

check("before the clip is known the page opens as it will stand: a sheet, the printer, no button", async () => {
  const { page, close } = await open("ready", { props: { opening: true } });
  assert.deepEqual(await page.evaluate(() => [
    document.querySelector("[data-clip-page]")!.getAttribute("data-clip-state"), document.querySelector("h1")!.getAttribute("aria-label"),
    document.querySelectorAll(".cl-empty").length, document.querySelectorAll("[data-clip-page] :is(button, a, video)").length,
  ]), ["loading", "กำลังเปิดคลิป", 1, 0]);
  await close();
});

await finish();
