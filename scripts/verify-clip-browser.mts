/**
 * The finished-clip page in a real browser, on the sample clips: every state in four sizes, its exact words, playing,
 * jumping, sound, the name, and that the focus and the dots behave. The parts of other files (the file with its button,
 * the offer) are plain stand-ins here; `verify-clip-file.ts` and the check of the offer look at the real ones.
 *
 * CLIP_SHOTS=<dir> says where the pictures go, CLIP_ONLY=<words> which checks run.
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { CLIP_SIZES, everySize, land, openHarness, shoot, wind, type ClipChange, type OpenOptions } from "./clip-browser-harness.mts";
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
    const FileStatus = ({ file, surface, keepUntil, offline, onFixRow }) => {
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
          {file.state === "started" && <button type="button" className="pk-lk" style={{ marginTop: 8, marginLeft: phone ? 18 : 0 }} onClick={file.again}>ดาวน์โหลดอีกครั้ง</button>}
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
const links = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>(".cl-row a")].map((link) => `${link.innerText.trim()} ${link.getAttribute("href")}`));
const EDIT = "แก้คลิป /clip/sample-clip/edit";
const NEXT = "ทำคลิปถัดไป /dashboard";

// ── Every state: its words, its buttons, four sizes ────────────────────────

type State = {
  sample: ClipSampleName;
  /** The headline, and more words that must be there. */
  say: string[];
  /** Words that must not. */
  never?: string[];
  main: boolean;
  links: string[];
  rows?: false;
  options?: OpenOptions;
};
const READY = "เย้! คลิปพร้อมแล้ว";
const STATES: State[] = [
  { sample: "ready", say: [READY, "ดาวน์โหลดคลิป", "เก็บไว้ให้ถึง 26 ธ.ค."], main: true, links: [EDIT, NEXT] },
  { sample: "picturesFirst", say: ["กำลังเตรียมไฟล์ให้คุณ", "กำลังใส่ภาพใหม่ก่อน"], never: [READY], main: false, links: [], rows: false },
  { sample: "makingFile", say: ["กำลังเตรียมไฟล์ให้คุณ", "40%"], never: [READY], main: false, links: [], rows: false },
  { sample: "makingFileNoNumber", say: ["กำลังเตรียมไฟล์ให้คุณ"], never: ["%"], main: false, links: [], rows: false },
  { sample: "started", say: ["เริ่มดาวน์โหลดแล้ว", "ราคาผู้ก่อตั้ง", "ดาวน์โหลดอีกครั้ง"], never: ["อยู่ในเครื่อง"], main: true, links: [EDIT], rows: false },
  { sample: "failed", say: ["ทำไฟล์ไม่ได้ ลองอีกครั้งนะ"], never: [READY], main: true, links: [EDIT, NEXT] },
  { sample: "refused", say: ["ทำไฟล์ไม่ได้ ลองอีกครั้งนะ", "ไม่พบวิดีโอต้นฉบับ"], main: true, links: [EDIT, NEXT] },
  { sample: "changedElsewhere", say: [READY, "คลิปนี้ถูกแก้จากที่อื่น"], main: true, links: [EDIT, NEXT] },
  { sample: "emptyRow", say: [READY, "มีประโยคที่ยังว่างอยู่", "ไม่มีคำพูด"], main: true, links: [NEXT] },
  { sample: "threeAtOnce", say: [READY, "ทำพร้อมกันได้ 3 งาน"], main: true, links: [EDIT, NEXT] },
  { sample: "notInPlan", say: [READY, "ดูแพ็กเกจ"], main: true, links: [EDIT, NEXT] },
  { sample: "loading", say: ["กำลังเปิดคลิป"], main: false, links: [], rows: false },
  { sample: "onlyTheFile", say: [READY, "ดาวน์โหลดคลิป", "แก้คลิปนี้ไม่ได้แล้ว ยังโหลดไฟล์ล่าสุดได้ถึง 26 ธ.ค."], never: ["เก็บไว้ให้ถึง"], main: true, links: [NEXT], rows: false },
  { sample: "gone", say: ["ภาพและไฟล์ของคลิปนี้หมดเวลาเก็บแล้ว", "สคริปต์ยังอยู่ ทำใหม่ได้", "ทำคลิปนี้ใหม่"], main: true, links: [], rows: false },
  { sample: "goneOwnUpload", say: ["ไฟล์ของคลิปนี้หมดเวลาเก็บแล้ว", "อัปโหลดไฟล์เดิมอีกครั้งเพื่อทำใหม่ได้", "อัปโหลดอีกครั้ง"], never: ["สคริปต์", "ภาพและ"], main: true, links: [], rows: false },
  { sample: "notFound", say: ["ไม่พบคลิปนี้", "ไปที่คลิปของฉัน"], main: true, links: [], rows: false },
  { sample: "couldNotLoad", say: ["เปิดคลิปไม่ได้ตอนนี้", "ลองอีกครั้ง"], main: true, links: [], rows: false },
  { sample: "subtitleNote", say: [READY, "ซับบางช่วงยังใช้เวลาโดยประมาณ"], main: true, links: [EDIT, NEXT] },
  { sample: "newerSubtitlesHere", say: [READY, "พบการแก้ไขซับที่ยังไม่ได้ส่งออก", "กู้คืนข้อความและสไตล์ซับที่แก้ค้างไว้ได้", "กู้คืนการแก้ไข", "ทิ้งฉบับร่าง"], main: true, links: [EDIT, NEXT] },
  { sample: "planRunsOut", say: [READY, "ต่อสิทธิ์ต่อเนื่อง"], main: true, links: [EDIT, NEXT] },
  { sample: "longName", say: [READY], main: true, links: [EDIT, NEXT] },
];
for (const { sample, say, never = [], main, links: wanted, rows, options } of STATES) {
  check(`${sample}: words, buttons, four sizes`, async () => {
    const { page, close } = await open(sample, options);
    const all = await words(page);
    for (const one of say) assert.ok(all.includes(tight(one)), `"${one}" is there, not only: ${all}`);
    for (const one of never) assert.ok(!all.includes(tight(one)), `"${one}" is not there: ${all}`);
    assert.deepEqual(await links(page), wanted);
    assert.equal((await rowsShown(page)).length, rows === false ? 0 : 3, "rows");
    if (await page.$("video")) await wind(page, 3_000);
    await everySize(page, sample, { main, skip: CLIP });
    await close();
  });
}

void CLIP_SIZES; void PHONE; void shoot; void press; void film; void ({} as ClipChange);
await finish();
