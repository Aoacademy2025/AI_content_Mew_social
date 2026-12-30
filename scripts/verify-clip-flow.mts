/**
 * The finished-clip page as a whole, in a real browser: the page with its real hooks behind the gate, and the real routes
 * on a throwaway database (`clip-real-server.mts`). Every state the page can be in, in four sizes, and what people do:
 * one press gives the file of what is on screen, a second press gives the same file, an agent changes the clip in
 * between, the page is loaded again while pictures go in or the file is made.
 *
 * CLIP_SHOTS=<dir> says where the pictures go, CLIP_ONLY=<words> which checks run.
 * In two halves of one to two minutes: CLIP_ONLY='real hooks' for the states, CLIP_ONLY='^(?!.*real hooks)' for the rest.
 */
import assert from "node:assert/strict";
import type { ElementHandle, Page } from "puppeteer";
import { CLIP_SIZES, firstScreen, land, measure, openHarness, shoot, wind, type Answer, type Answerer, type OpenOptions } from "./clip-browser-harness.mts";
import { startRealServer, type Clip } from "./clip-real-server.mts";
import type { ClipSession } from "../src/app/(dashboard)/video-editor/_v2/clip-session-types";
import { CLIP_SAMPLES, sampleSession } from "./fixtures/clip-session";

const PHONE = [390, 844] as const;
/** Here the scene has to give way, or the buttons under the main one lie under the menu. */
const LOWER_PHONE = [390, 780] as const;
/** Words and pictures of the clip itself: they are checked with the editor. */
const FILM = ".cl-layers";

const [harness, server] = await Promise.all([
  openHarness({
    frame: true,
    // The faces of the subtitles are Google's and are fetched by the browser: no net in this check.
    stubs: {
      "@/components/subtitle-fonts": "export const SubtitleFonts = () => null;",
      // The real page, and the check has its session in hand: see `choosePicture`.
      "./clip-page": `
        import { ClipPage as Page } from "./src/components/clip/clip-page";
        export * from "./src/components/clip/clip-page";
        export const ClipPage = (props) => { window.__session = props.session; return <Page {...props} />; };
      `,
    },
    view: `
      import { usePathname } from "next/navigation";
      import { ClipGate } from "./src/components/clip/clip-gate";
      const { projectId, shares } = window.__given.over.props;
      if (!location.pathname.includes(projectId)) history.replaceState(null, "", "/clip/" + projectId);
      // What the browser is given to download: a headless one goes away when several pages really do it.
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (!this.hasAttribute("download")) return click.call(this);
        sessionStorage.setItem("given", JSON.stringify([...JSON.parse(sessionStorage.getItem("given") ?? "[]"), { url: this.getAttribute("href"), name: this.download }]));
      };
      if (shares) Object.assign(navigator, { canShare: () => true, share: async () => {} });
      // Another page of the studio, without a new page load.
      const View = () => usePathname() === "/styles" ? <div data-clip-page="other" /> : <ClipGate projectId={projectId} page="finished" />;
    `,
  }),
  startRealServer(),
]);
await server.enter();
const { open, check, finish } = harness;

type Person = Awaited<ReturnType<typeof server.person>>;
type Visit = Omit<OpenOptions, "answer" | "props"> & { shares?: boolean; before?: Answerer };

/** `before`: may answer instead of the server. */
async function visit(person: Person, projectId: string, { shares = false, before, ...options }: Visit = {}) {
  const real = server.answers(person);
  const opened = await open("ready", {
    ...options, props: { projectId, shares },
    answer: async (request): Promise<Answer> => await before?.(request) ?? await real(request),
  });
  // The browser may ask before it leaves a page with something unsaved. Here everybody leaves.
  const asked: string[] = [];
  opened.page.on("dialog", (dialog) => { asked.push(dialog.type()); void dialog.accept(); });
  /** Loads the page again and gives what the browser asked before. It asks only somebody who has pressed something on the page. */
  const again = async () => {
    asked.length = 0;
    await opened.page.click("h1");
    await opened.page.reload();
    return [...asked];
  };
  return { ...opened, again, given: () => opened.page.evaluate(() => JSON.parse(sessionStorage.getItem("given") ?? "[]") as { url: string; name: string }[]) };
}

// ── Looking at the page ────────────────────────────────────────────────────

/** The page gets there, or the check says what is there instead. */
async function reaches(page: Page, wanted: string) {
  await page.waitForSelector(wanted, { timeout: 25_000 }).catch(async (error: Error) => {
    const there = await page.evaluate(() => ({
      address: location.pathname, clip: document.querySelector("[data-clip-state]")?.getAttribute("data-clip-state"),
      file: document.querySelector("[data-file-state]")?.getAttribute("data-file-state"), asked: { ...localStorage }, words: document.body.innerText.slice(0, 300),
    }));
    throw new Error(`${error.message}, there is ${JSON.stringify(there)}`);
  });
  await land(page);
}
const clipState = (page: Page, state: string) => reaches(page, `[data-clip-page="finished"][data-clip-state="${state}"]`);
const fileState = (page: Page, state: string) => reaches(page, `[data-file-state="${state}"]`);
/** Without spaces: a sentence can be cut into parts and lines anywhere. */
const tight = (text: string) => text.replace(/\s+/g, "");
const words = async (page: Page) => tight(await page.evaluate((film) =>
  [document.querySelector("h1")?.getAttribute("aria-label"), ...window.__look.texts(film).map(({ content }) => content)].join("\n"), FILM));
async function says(page: Page, there: string[], never: string[] = []) {
  const all = await words(page);
  for (const one of there) assert.ok(all.includes(tight(one)), `"${one}" is there, not only: ${all}`);
  for (const one of never) assert.ok(!all.includes(tight(one)), `"${one}" is not there: ${all}`);
}
async function press(page: Page, name: string) {
  const found = await page.evaluateHandle((wanted) => [...document.querySelectorAll<HTMLElement>("[data-clip-page] :is(button, a)")]
    .find((node) => (node.getAttribute("aria-label") ?? node.innerText).replace(/\s+/g, " ").trim() === wanted) ?? null, name);
  const node = found.asElement() as ElementHandle<HTMLElement> | null;
  assert.ok(node, `"${name}" is on the page`);
  await node.evaluate((one) => one.click());
}
const GET_FILE = "ดาวน์โหลดคลิป";
const rowsShown = (page: Page) => page.evaluate(() => window.__look.within(".cl-rows > div button span").map((row) => row.textContent!));
/** "แก้คลิป" stands beside "ดาวน์โหลดอีกครั้ง" after a download, else in the page's own row. */
const links = (page: Page) => page.$$eval(":is(.cl-row, .cf-two) a", (all) => all.map((link) => `${(link as HTMLElement).innerText.trim()} ${link.getAttribute("href")}`));
async function until<T>(what: string, look: () => Promise<T | null | undefined | false>): Promise<T> {
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
    const found = await look();
    if (found) return found;
  }
  throw new Error(`waited for ${what}`);
}
/** The job of new pictures is a `create` like the first one of the clip. */
const newJob = (clip: Clip, type: "export" | "create", count = 1) => until(`job ${count} (${type})`, async () => (await server.jobsOf(clip, type))[count - 1]);

/** Presses the main button and lets the worker make the file. Gives the job and what is in the file. */
async function download(page: Page, clip: Clip, count = 1) {
  await press(page, GET_FILE);
  const job = await newJob(clip, "export", count);
  const { videoUrl } = await server.finish(job.id);
  await fileState(page, "started");
  return { jobId: job.id, videoUrl, burn: server.burns.get(videoUrl) as Burn };
}
type Burn = { keywordPopups: { text: string }[]; headlineHook?: { headline: string } };
/** The words that were burned, as the page shows them: a card may stand in two lines of the file. */
const burned = (burn: Burn) => tight(burn.keywordPopups.map(({ text }) => text).join(""));
const SAID = tight(sampleSession().captions.map(({ text }) => text).join(""));
/**
 * After a download: "ดาวน์โหลดอีกครั้ง" and "แก้คลิป" side by side, the small links after them, and none of it cut by the
 * bottom of the first screen. The offer is whole on the first screen of 1440x900, the two buttons on that of a phone that is not low.
 */
const afterDownload = (page: Page) => page.evaluate(() => {
  const { called, room, within } = window.__look;
  const { floor } = room();
  const all = within("[data-clip-page] :is(button, a)");
  const [again, edit] = ["ดาวน์โหลดอีกครั้ง", "แก้คลิป"].map((name) => all.find((node) => (node as HTMLElement).innerText.trim() === name));
  if (!again || !edit) return ["one of the two buttons is not there"];
  const [one, two] = [again.getBoundingClientRect(), edit.getBoundingClientRect()];
  const wrong: string[] = [];
  if (Math.abs(one.top - two.top) > 1 || Math.abs(one.bottom - two.bottom) > 1 || one.right > two.left) wrong.push("the two buttons are not side by side");
  const small = within("[data-file-state] .pk-lk");
  if (!small.length) wrong.push("no small link");
  for (const link of small) {
    const box = link.getBoundingClientRect();
    if (!(edit.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING) || (box.top < one.bottom && box.left < two.right)) wrong.push(`${called(link)} is not after them`);
  }
  const phone = window.innerWidth < 761;
  for (const node of [again, edit, ...small]) {
    const { top, bottom } = node.getBoundingClientRect();
    if (phone && top < floor && bottom > floor) wrong.push(`${called(node)} is cut by the menu`);
  }
  if (phone && window.innerHeight > 740 && one.bottom > floor) wrong.push("the two buttons are not on the first screen");
  const offer = document.querySelector(".of")?.getBoundingClientRect();
  if (offer && window.innerWidth === 1440 && offer.bottom + 8 > window.innerHeight) wrong.push(`the offer ends at ${Math.round(offer.bottom)} of ${window.innerHeight}`);
  return wrong;
});
/** Everything about the page that can be measured, and its pictures. */
async function sizes(page: Page, name: string, main = true, twin = false) {
  const started = await page.$('[data-file-state="started"]') !== null;
  for (const [place, [width, height]] of CLIP_SIZES.entries()) {
    await page.setViewport({ width, height });
    await shoot(page, name);
    const least = twin && place % 3;
    assert.deepEqual(least ? await firstScreen(page, main) : await measure(page, { main, skip: FILM }), least ? [] : {}, `${name} at ${width}x${height}`);
    if (started) assert.deepEqual(await afterDownload(page), [], `${name} at ${width}x${height}`);
  }
  if (!started) return;
  await page.setViewport({ width: LOWER_PHONE[0], height: LOWER_PHONE[1] });
  await land(page);
  assert.deepEqual([await firstScreen(page, main), await afterDownload(page)], [[], []], `${name} at ${LOWER_PHONE.join("x")}`);
}
const UNSAVED = "คำที่ยังไม่ได้บันทึก";
/** This browser still has words of the clip that never reached the server. */
const keepsUnsavedWords = (page: Page, person: Person, clip: Clip) => page.evaluate(([key, draft]) => localStorage.setItem(key, draft), [
  `editor-v2-subtitle-draft:${person.id}:${clip.id}:${clip.baseJobId}`,
  JSON.stringify({ version: 1, jobId: clip.baseJobId, savedAt: Date.now(), captions: saying(UNSAVED), overrides: {}, cfg: sampleSession().look, cardLen: "sentence", tailHoldMs: 0 }),
]);
const saying = (first: string) => sampleSession().captions.map((caption, place) => (place ? caption : { ...caption, text: first }));

// ── Every state, with the real hooks ───────────────────────────────────────

const READY = "คลิปพร้อมแล้ว";
const edit = (clip: Clip) => `แก้คลิป /clip/${clip.id}/edit`;
const NEXT = "ทำคลิปถัดไป /dashboard";
/** A picture of the person's own, on the clip in place of the third one. */
const OWN_PICTURE = (person: Person) => [{
  index: 2, edit: { src: `/api/stocks/stock-${person.id}-window-pexels-0000000000000001.mp4`, keyword: "กาแฟ", clipDuration: 7, replacementKind: "stock" },
}];

type Held = Window & { __session: ClipSession };
/** Pictures are chosen on the edit page. Here it is done with this page's own session: it has to keep them just the same. */
const choosePicture = (page: Page, person: Person) => page.evaluate(({ index, edit: { src, keyword, clipDuration } }) =>
  (window as unknown as Held).__session.setPicture(index, { kind: "stock", src, keyword, clipDuration }), OWN_PICTURE(person)[0]);
const saveIs = (page: Page, wanted: ClipSession["save"]) => page.waitForFunction((save) => (window as unknown as Held).__session.save === save, {}, wanted);
/** The pictures go in and the file follows by itself: it is burned on the clip that has the person's picture. */
async function pictureInTheFile(page: Page, person: Person, clip: Clip, turn = 1) {
  await fileState(page, "pictures");
  const redone = await server.finish((await newJob(clip, "create", turn)).id);
  const { videoUrl } = await server.finish((await newJob(clip, "export")).id);
  await fileState(page, "started");
  isOnTheClip(person, redone.videoUrl, videoUrl);
  return videoUrl;
}
function isOnTheClip(person: Person, redone: string, file: string) {
  assert.equal((server.burns.get(file) as { videoUrl: string }).videoUrl, redone, "burned on the clip with the new picture");
  assert.equal((server.burns.get(redone) as { bgVideos: { src: string }[] }).bgVideos[2].src, OWN_PICTURE(person)[0].edit.src, "the picture");
}

type State = {
  name: string;
  /** Brings the page there. */
  make: () => Promise<{ page: Page; clip: Clip; close: () => Promise<void> }>;
  say: string[];
  never?: string[];
  main: boolean;
  links: (clip: Clip) => string[];
  rows?: false;
  /** Built like another state, with other words: measured in the widest and the lowest window only. */
  twin?: true;
};
/** A clip of a new person, opened. */
async function opened({ setup, visit: how, who, state = "ready", prepare }: {
  setup?: Parameters<typeof server.clip>[1]; visit?: Visit; who?: Parameters<typeof server.person>[0]; state?: string;
  prepare?: (clip: Clip, person: Person) => Promise<unknown>;
} = {}) {
  const person = await server.person(who);
  const clip = await server.clip(person, setup);
  await prepare?.(clip, person);
  const seen = await visit(person, clip.id, how);
  await clipState(seen.page, state);
  return { ...seen, person, clip };
}
/** The browser writes every refusal of the server in its console. */
const REFUSES = { visit: { netErrors: true } };
const like = (name: keyof typeof CLIP_SAMPLES) => ({ session: CLIP_SAMPLES[name]().session });
/** The file is asked for, and this is what became of it. */
const pressed = (then: (jobId: string) => Promise<unknown>, state: string, how: Parameters<typeof opened>[0] = {}) => async () => {
  const seen = await opened(how);
  await press(seen.page, GET_FILE);
  await then((await newJob(seen.clip, "export")).id);
  await fileState(seen.page, state);
  return seen;
};
const TOO_LONG = CLIP_SAMPLES.notInPlan().file.message!;
const both = (clip: Clip) => [edit(clip), NEXT];
const STATES: State[] = [
  { name: "ready", make: () => opened(), say: [READY, GET_FILE, "เก็บไว้ให้ถึง 26 ธ.ค.", "โหลดเก็บไว้ในเครื่องได้เลย"], main: true, links: both },
  {
    name: "picturesFirst", main: false, links: () => [], rows: false,
    say: ["กำลังเตรียมไฟล์ให้คุณ", "กำลังใส่ภาพใหม่ก่อน ใช้เวลาไม่กี่นาที", "เปิดหน้านี้ค้างไว้"], never: [READY],
    make: async () => {
      const seen = await opened({ visit: { netErrors: true }, prepare: (clip, person) => server.save(clip, { windows: OWN_PICTURE(person) }) });
      await press(seen.page, GET_FILE);
      await fileState(seen.page, "pictures");
      return seen;
    },
  },
  {
    name: "makingFile", main: false, links: () => [], rows: false,
    make: async () => {
      const seen = await pressed((id) => server.work(id, 40), "making")();
      await seen.page.waitForSelector("[role=progressbar][aria-valuenow='40']");
      return seen;
    },
    say: ["กำลังเตรียมไฟล์ให้คุณ", "40%", "ปกติไม่ถึงนาที เสร็จแล้วเริ่มดาวน์โหลดให้เอง", "ปิดหน้านี้ได้ ไฟล์พร้อมแล้วเราบอก"], never: [READY],
  },
  { name: "makingFileNoNumber", twin: true, make: pressed(async () => {}, "making"), say: ["กำลังเตรียมไฟล์ให้คุณ"], never: ["%"], main: false, links: () => [], rows: false },
  {
    name: "started", make: pressed((id) => server.finish(id), "started"), main: true, links: (clip) => [edit(clip)],
    say: ["เริ่มดาวน์โหลดแล้ว", "เสร็จแล้วหาได้ในโฟลเดอร์ดาวน์โหลด", "ดาวน์โหลดอีกครั้ง", "ตั้งเวลาโพสต์"], never: [READY, "ดูแพ็กเกจ", "ไฟล์สำหรับใส่เสียงใน TikTok"],
  },
  {
    // Somebody without a plan sees the offer, and it stands where the rows were.
    name: "startedOffer", main: true, links: (clip) => [edit(clip)], rows: false,
    say: ["เริ่มดาวน์โหลดแล้ว", "ดาวน์โหลดอีกครั้ง", "PRO เดือนละ", "ดูแพ็กเกจ"], never: [READY],
    make: async () => {
      const seen = await pressed((id) => server.finish(id), "started", { who: { plan: "FREE", team: false } })();
      await seen.page.waitForSelector(".of");
      return seen;
    },
  },
  { name: "failed", make: pressed((id) => server.fail(id, "render_failed", "render exploded"), "failed"), say: ["ทำไฟล์ไม่ได้ ลองอีกครั้งนะ", "คลิปยังอยู่ครบ", "ลองอีกครั้ง"], never: [READY, "exploded"], main: true, links: both },
  { name: "notInPlan", make: pressed((id) => server.fail(id, "duration_exceeded", TOO_LONG), "not_in_plan"), say: [READY, TOO_LONG, "ดูแพ็กเกจ"], main: true, links: both },
  {
    name: "refused", twin: true, say: ["ทำไฟล์ไม่ได้ ลองอีกครั้งนะ", "วิดีโอต้นฉบับยังไม่พร้อม"], main: true, links: both,
    make: async () => {
      const seen = await opened(REFUSES);
      await server.prisma.videoJob.update({ where: { id: seen.clip.baseJobId }, data: { status: "canceled" } });
      await press(seen.page, GET_FILE);
      await fileState(seen.page, "refused");
      return seen;
    },
  },
  {
    name: "changedElsewhere", say: [READY, "คลิปนี้ถูกแก้จากที่อื่น", "โหลดอันล่าสุดให้แล้ว ดูแล้วกดอีกครั้ง", "ประโยคจากเครื่องอื่น", GET_FILE], main: true, links: both,
    make: async () => {
      const seen = await opened(REFUSES);
      await server.save(seen.clip, { captions: saying("ประโยคจากเครื่องอื่น") });
      await press(seen.page, GET_FILE);
      await fileState(seen.page, "changed_elsewhere");
      return seen;
    },
  },
  {
    name: "emptyRow", say: [READY, "มีประโยคที่ยังว่างอยู่", "ใส่ข้อความก่อนดาวน์โหลด"], main: true, links: () => [NEXT],
    make: async () => {
      const { captions, rows } = sampleSession();
      const seen = await opened({ prepare: (clip) => server.save(clip, { captions: captions.map((caption, place) => rows[1].captionIndexes.includes(place) ? { ...caption, text: "" } : caption) }) });
      await press(seen.page, GET_FILE);
      await fileState(seen.page, "empty_row");
      return seen;
    },
  },
  {
    name: "threeAtOnce", twin: true, say: [READY, "ทำพร้อมกันได้ 3 งาน", "รอให้เสร็จสักงานก่อน"], main: true, links: both,
    make: async () => {
      const seen = await opened({ ...REFUSES, prepare: async (_, person) => { for (let one = 0; one < 3; one += 1) await server.clip(person, { status: "processing" }); } });
      await press(seen.page, GET_FILE);
      await fileState(seen.page, "too_many");
      return seen;
    },
  },
  { name: "loading", make: () => opened({ state: "loading", visit: { before: ({ path }) => (path.startsWith("/api/editor-projects/") ? "never" : null) } }), say: ["กำลังเปิดคลิป"], main: false, links: () => [], rows: false },
  {
    name: "onlyTheFile", main: true, links: () => [NEXT], rows: false, never: ["เก็บไว้ให้ถึง"],
    say: [READY, GET_FILE, "แก้คลิปนี้ไม่ได้แล้ว ยังโหลดไฟล์ล่าสุดได้ถึง 26 ธ.ค."],
    make: () => opened({ state: "file_only", prepare: async (clip) => {
      const { id } = await server.askFor(clip);
      await server.finish(id);
      await server.expire(clip);
    } }),
  },
  { name: "gone", make: () => opened({ state: "gone", setup: { expired: true } }), say: ["ภาพและไฟล์ของคลิปนี้หมดเวลาเก็บแล้ว", "สคริปต์ยังอยู่ ทำใหม่ได้", "ทำคลิปนี้ใหม่"], main: true, links: () => [], rows: false },
  {
    name: "goneOwnUpload", twin: true, make: () => opened({ state: "gone", setup: { expired: true, ...like("ownUpload") } }),
    say: ["ไฟล์ของคลิปนี้หมดเวลาเก็บแล้ว", "อัปโหลดไฟล์เดิมอีกครั้งเพื่อทำใหม่ได้", "อัปโหลดอีกครั้ง"], never: ["สคริปต์", "ภาพและ"], main: true, links: () => [], rows: false,
  },
  {
    name: "notFound", say: ["ไม่พบคลิปนี้", "ไปที่คลิปของฉัน"], main: true, links: () => [], rows: false,
    make: async () => {
      // Somebody else's clip is not found, like one that never was.
      const clip = await server.clip(await server.person());
      const seen = await visit(await server.person(), clip.id, { netErrors: true });
      await clipState(seen.page, "not_found");
      return { ...seen, clip };
    },
  },
  {
    name: "couldNotLoad", twin: true, say: ["เปิดคลิปไม่ได้ตอนนี้", "ลองอีกครั้ง"], main: true, links: () => [], rows: false,
    make: () => opened({ state: "load_failed", visit: { netErrors: true, before: ({ path }) => (path.startsWith("/api/editor-projects/") ? { status: 500, body: { error: "internal_error" } } : null) } }),
  },
  {
    name: "subtitleNote", say: [READY, "ซับบางช่วงยังใช้เวลาโดยประมาณ"], main: true, links: both,
    make: () => opened({ setup: { output: { subtitleEvidence: { verification: { acoustic: { applied: true, status: "partial" } } } } } }),
  },
  {
    name: "planRunsOut", say: [READY, "ต่อสิทธิ์ต่อเนื่อง"], main: true, links: both,
    make: async () => {
      const seen = await opened({ who: { team: false, runsOut: true } });
      await seen.page.waitForFunction(() => document.body.innerText.includes("ต่อสิทธิ์ต่อเนื่อง"));
      return seen;
    },
  },
  { name: "presenter", twin: true, make: () => opened({ setup: like("presenter") }), say: [READY, GET_FILE], main: true, links: both },
  { name: "ownUpload", twin: true, make: () => opened({ setup: like("ownUpload") }), say: [READY, GET_FILE], main: true, links: both },
  { name: "longName", twin: true, make: () => opened({ setup: like("longName") }), say: [READY], main: true, links: both },
  { name: "tenMinutes", twin: true, make: () => opened({ setup: like("tenMinutes") }), say: [READY, GET_FILE], main: true, links: both },
];
for (const { name, make, say, never, main, links: wanted, rows, twin } of STATES) {
  check(`${name}: with the real hooks, words, buttons, four sizes`, async () => {
    const { page, clip, close } = await make();
    if (await page.$("video")) await wind(page, 3_000);
    await says(page, say, never);
    assert.deepEqual(await links(page), wanted(clip));
    assert.equal((await rowsShown(page)).length, rows === false ? 0 : 3, "rows");
    await sizes(page, name, main, twin);
    await close();
  });
}

// ── One press gives the file ───────────────────────────────────────────────

check("the first press: one job, one file, and in it is what is on screen", async () => {
  const { page, clip, given, requests, close } = await opened();
  const { videoUrl, burn } = await download(page, clip);
  assert.deepEqual(await given(), [{ url: videoUrl, name: `${sampleSession().name}.mp4` }]);
  assert.equal((await server.jobsOf(clip)).length, 1);
  assert.equal(burned(burn), SAID, "the words");
  assert.equal(burn.headlineHook?.headline, sampleSession().headline.headline, "the headline");
  assert.equal(requests.filter(({ method, path }) => method === "POST" && path === "/api/videos/jobs").length, 1);
  await close();
});

check("downloaded, given another name, downloaded again: the same file at once, under the new name", async () => {
  const { page, clip, given, close } = await opened();
  const { videoUrl } = await download(page, clip);
  await page.focus(".cl-name input");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("คลิปใหม่");
  await page.keyboard.press("Enter");
  await until("the name is saved", async () => JSON.parse((await server.prisma.editorProject.findUniqueOrThrow({ where: { id: clip.id } })).draftJson!).projectTitle === "คลิปใหม่");
  await press(page, "ดาวน์โหลดอีกครั้ง");
  assert.deepEqual(await given(), [{ url: videoUrl, name: `${sampleSession().name}.mp4` }, { url: videoUrl, name: "คลิปใหม่.mp4" }]);
  // A visit later the button is the usual one again, and the server finds the file that is there.
  await page.reload();
  await fileState(page, "ready");
  await press(page, GET_FILE);
  await fileState(page, "started");
  assert.deepEqual((await given())[2], { url: videoUrl, name: "คลิปใหม่.mp4" });
  assert.equal((await server.jobsOf(clip)).length, 1, "no second file was made");
  await close();
});

check("an agent changes the clip between two presses: nothing old is handed over, the next press gives its words", async () => {
  const { page, person, clip, given, close } = await opened({ ...REFUSES, setup: { held: true } });
  const { videoUrl } = await download(page, clip);
  const changed = await server.agent.setCaptionTextTool(person.id, { jobId: clip.baseJobId, index: 0, text: "คำของเอไอ" }) as { error?: unknown };
  assert.equal(changed.error, undefined, JSON.stringify(changed));
  await page.reload();
  await fileState(page, "ready");
  assert.ok((await words(page)).includes(tight("คำของเอไอ")), "the agent's words are on screen");
  await server.agent.setCaptionTextTool(person.id, { jobId: clip.baseJobId, index: 0, text: "คำใหม่กว่า" });
  await press(page, GET_FILE);
  await fileState(page, "changed_elsewhere");
  assert.equal((await given()).length, 1);
  await says(page, ["คำใหม่กว่า"]);
  const second = await download(page, clip, 2);
  assert.notEqual(second.videoUrl, videoUrl);
  assert.ok(burned(second.burn).startsWith(tight("คำใหม่กว่า")), burned(second.burn));
  assert.equal((await given())[1].url, second.videoUrl);
  await close();
});

check("loaded again while the pictures go in: the file comes without a press, with the new picture", async () => {
  const { page, clip, person, given, again, close } = await opened({ visit: { netErrors: true }, prepare: (made, who) => server.save(made, { windows: OWN_PICTURE(who) }) });
  await press(page, GET_FILE);
  await fileState(page, "pictures");
  const pictures = await newJob(clip, "create");
  assert.deepEqual(await again(), [], "the browser asks nothing");
  await fileState(page, "pictures");
  await says(page, ["กำลังเตรียมไฟล์ให้คุณ"]);
  const redone = await server.finish(pictures.id);
  const file = await newJob(clip, "export");
  const { videoUrl } = await server.finish(file.id);
  await fileState(page, "started");
  assert.deepEqual((await given()).map(({ url }) => url), [videoUrl]);
  isOnTheClip(person, redone.videoUrl, videoUrl);
  assert.equal((await server.jobsOf(clip)).length, 2, "one job for the pictures and one for the file");
  await close();
});

check("the pictures are in and the page is loaded again while the file is made: it goes on, and the file comes once", async () => {
  const { page, clip, person, given, again, close } = await opened({ prepare: (made, who) => server.save(made, { windows: OWN_PICTURE(who) }) });
  await press(page, GET_FILE);
  const redone = await server.finish((await newJob(clip, "create")).id);
  const file = await newJob(clip, "export");
  await server.work(file.id, 45);
  await page.waitForFunction((id) => JSON.stringify(localStorage).includes(id), {}, file.id);
  await again();
  await fileState(page, "making");
  const { videoUrl } = await server.finish(file.id);
  await fileState(page, "started");
  assert.deepEqual((await given()).map(({ url }) => url), [videoUrl]);
  isOnTheClip(person, redone.videoUrl, videoUrl);
  await close();
});

check("a picture is chosen and the page loaded again: the browser asks nothing, and the file has the picture", async () => {
  const { page, clip, person, given, again, close } = await opened({ visit: { netErrors: true } });
  await choosePicture(page, person);
  await saveIs(page, "saved");
  assert.deepEqual(await again(), [], "the server has everything");
  await clipState(page, "ready");
  await saveIs(page, "saved");
  assert.equal(await page.$(".cl-strip"), null, "nothing is offered again");
  await press(page, GET_FILE);
  const videoUrl = await pictureInTheFile(page, person, clip);
  assert.deepEqual((await given()).map(({ url }) => url), [videoUrl]);
  assert.deepEqual(await again(), [], "after the file");
  await close();
});

check("after the file with a new picture the page is left: no slip says that the clip is finished", async () => {
  const { page, clip, person, close } = await opened({ visit: { netErrors: true } });
  await choosePicture(page, person);
  await saveIs(page, "saved");
  // The server does call it news: its film is minutes younger than the last visit.
  const heard = page.waitForResponse(async (response) => response.url().endsWith("/api/videos/jobs/active")
    && ((await response.json()) as { ready: { projectId: string }[] }).ready.some(({ projectId }) => projectId === clip.id));
  await press(page, GET_FILE);
  await pictureInTheFile(page, person, clip);
  await heard;
  await page.evaluate(() => (window as unknown as { __go: (to: string) => void }).__go("/styles"));
  await page.waitForSelector("[data-clip-page=other]");
  await land(page);
  assert.equal(await page.$(".pk-slip"), null);
  await close();
});

check("a picture that never reached the server: the browser asks, the page offers it, and the file has it", async () => {
  let cut = true;
  const { page, clip, person, again, close } = await opened({ visit: {
    netErrors: true, before: ({ method, path }) => (cut && method === "PUT" && path.endsWith("/subtitle-draft") ? "cut" : null),
  } });
  await choosePicture(page, person);
  await saveIs(page, "unsaved");
  assert.deepEqual(await again(), ["beforeunload"]);
  cut = false;
  await clipState(page, "ready");
  // What is offered is said by the session, which knows what it holds.
  const { title, description, restoreLabel, discardLabel } = (await page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as Held).__session.restore)) as ClipSession["restore"]))!;
  assert.equal(await page.$eval(".cl-strip", (strip) => strip.textContent), `${title} ${description}${restoreLabel}${discardLabel}`);
  await press(page, restoreLabel);
  await saveIs(page, "saved");
  assert.equal(await page.$(".cl-strip"), null);
  await press(page, GET_FILE);
  await pictureInTheFile(page, person, clip);
  await close();
});

/** An agent writes the first line of the clip. It knows the clip by its first job, whatever pictures went in since. */
async function agentWrites(person: Person, clip: Clip, text: string) {
  const changed = await server.agent.setCaptionTextTool(person.id, { jobId: clip.baseJobId, index: 0, text }) as { error?: unknown };
  assert.equal(changed.error, undefined, JSON.stringify(changed));
}

check("an agent changes the clip as the pictures go in: no file, the pictures are in, and the next press gives both", async () => {
  // The page asks every few seconds whether the pictures are in. The agent is a little faster.
  let made = "";
  let written = () => {};
  const agentWasHere = new Promise<void>((go) => { written = go; });
  const { page, person, clip, given, again, close } = await opened({ setup: { held: true }, visit: {
    netErrors: true, before: async ({ path }) => { if (made && path === `/api/videos/jobs/${made}`) await agentWasHere; return null; },
  } });
  await choosePicture(page, person);
  await saveIs(page, "saved");
  await press(page, GET_FILE);
  await fileState(page, "pictures");
  made = (await newJob(clip, "create")).id;
  const redone = await server.finish(made);
  await agentWrites(person, clip, "คำของเอไอ");
  written();
  await fileState(page, "changed_elsewhere");
  await says(page, ["คลิปนี้ถูกแก้จากที่อื่น", "โหลดอันล่าสุดให้แล้ว ดูแล้วกดอีกครั้ง", "คำของเอไอ", GET_FILE]);
  assert.deepEqual([await given(), (await server.jobsOf(clip, "export")).length], [[], 0], "nobody gets a file they have not seen");
  assert.deepEqual(await again(), [], "the server has everything");
  await clipState(page, "ready");
  const { videoUrl, burn } = await download(page, clip);
  isOnTheClip(person, redone.videoUrl, videoUrl);
  assert.ok(burned(burn).startsWith(tight("คำของเอไอ")), burned(burn));
  assert.equal((await server.jobsOf(clip)).length, 2, "the pictures went in once");
  await close();
});

check("an agent changes the clip before the pictures are in: no file, nothing is lost, and the next press gives both", async () => {
  const { page, person, clip, given, again, close } = await opened({ ...REFUSES, setup: { held: true } });
  await choosePicture(page, person);
  await saveIs(page, "saved");
  await press(page, GET_FILE);
  await fileState(page, "pictures");
  const pictures = await newJob(clip, "create");
  await agentWrites(person, clip, "คำของเอไอ");
  // The worker does not put a version in that is no longer the newest.
  await assert.rejects(server.finish(pictures.id), /มีการแก้ไขใหม่ระหว่าง/);
  await fileState(page, "changed_elsewhere");
  await says(page, ["คลิปนี้ถูกแก้จากที่อื่น"], ["Apply"]);
  assert.deepEqual([await given(), (await server.jobsOf(clip, "export")).length], [[], 0], "no file");
  assert.deepEqual(await again(), [], "the server has everything");
  await clipState(page, "ready");
  await says(page, ["คำของเอไอ"]);
  await press(page, GET_FILE);
  const videoUrl = await pictureInTheFile(page, person, clip, 2);
  assert.ok(burned(server.burns.get(videoUrl) as Burn).startsWith(tight("คำของเอไอ")));
  await close();
});

check("something is changed while the pictures go in: the pictures stay, no file is made, and it is said", async () => {
  const { page, person, clip, given, close } = await opened({ visit: { netErrors: true }, prepare: (made, who) => server.save(made, { windows: OWN_PICTURE(who) }) });
  await keepsUnsavedWords(page, person, clip);
  await page.reload();
  await clipState(page, "ready");
  await press(page, GET_FILE);
  await fileState(page, "pictures");
  await press(page, "กู้คืนการแก้ไข");
  await server.finish((await newJob(clip, "create")).id);
  await fileState(page, "ready");
  await says(page, ["เปลี่ยนภาพให้แล้ว", "คลิปถูกแก้ระหว่างรอ", "กดดาวน์โหลดอีกครั้ง"], ["ทำไฟล์ไม่ได้"]);
  assert.deepEqual([await given(), (await server.jobsOf(clip, "export")).length], [[], 0]);
  await sizes(page, "picturesInAndChanged");
  const { burn } = await download(page, clip);
  assert.ok(burned(burn).startsWith(tight(UNSAVED)), burned(burn));
  await close();
});

check("loaded again while the file is made: it comes once, and not again on the visit after", async () => {
  const { page, clip, given, close } = await opened();
  await press(page, GET_FILE);
  const job = await newJob(clip, "export");
  // The job is there a moment before the page has heard of it.
  await page.waitForFunction((id) => JSON.stringify(localStorage).includes(id), {}, job.id);
  await page.reload();
  await fileState(page, "making");
  const { videoUrl } = await server.finish(job.id);
  await fileState(page, "started");
  assert.deepEqual((await given()).map(({ url }) => url), [videoUrl]);
  await page.reload();
  await fileState(page, "ready");
  assert.equal((await given()).length, 1);
  await close();
});

check("edited after the file was ordered, then reloaded: the older file is never handed over, and one press makes the new one", async () => {
  const { page, person, clip, given, close } = await opened({ setup: { held: true } });
  await press(page, GET_FILE);
  const first = await newJob(clip, "export");
  await page.waitForFunction((id) => JSON.stringify(localStorage).includes(id), {}, first.id);
  // Edits saved while the older file is being made.
  await agentWrites(person, clip, "คำใหม่หลังสั่งไฟล์");
  await page.reload();
  await clipState(page, "ready");
  await fileState(page, "ready");
  await says(page, ["คำใหม่หลังสั่งไฟล์", GET_FILE]);
  assert.deepEqual(await given(), [], "while the older file is still making");
  // The older file finishes in the background: still never handed over or called started.
  await server.finish(first.id);
  await page.reload();
  await clipState(page, "ready");
  await fileState(page, "ready");
  await says(page, ["คำใหม่หลังสั่งไฟล์", GET_FILE]);
  assert.deepEqual(await given(), [], "after the older file finished");
  // One press makes the file of what is on screen, and reloading while that new file is making shows making.
  await press(page, GET_FILE);
  const second = await newJob(clip, "export", 2);
  await server.work(second.id, 45);
  await page.waitForFunction((id) => JSON.stringify(localStorage).includes(id), {}, second.id);
  await page.reload();
  await fileState(page, "making");
  await page.waitForSelector("[role=progressbar][aria-valuenow='45']");
  const { videoUrl } = await server.finish(second.id);
  await fileState(page, "started");
  assert.deepEqual((await given()).map(({ url }) => url), [videoUrl]);
  assert.ok(burned(server.burns.get(videoUrl) as Burn).startsWith(tight("คำใหม่หลังสั่งไฟล์")));
  await close();
});

check("the page is left while the file is made: the slip says when it is ready, leads to the clip, and that hands it over once", async () => {
  const { page, clip, given, close } = await opened();
  const leave = () => page.evaluate(() => (window as unknown as { __go: (to: string) => void }).__go("/styles"));
  await press(page, GET_FILE);
  const job = await newJob(clip, "export");
  await page.waitForFunction((id) => JSON.stringify(localStorage).includes(id), {}, job.id);
  await leave();
  await page.waitForSelector("[data-clip-page=other]");
  const { videoUrl } = await server.finish(job.id);
  await reaches(page, ".pk-slip");
  assert.deepEqual(await page.$eval(".pk-slip", (slip) => [slip.querySelector("b")!.textContent, slip.querySelector("a")!.textContent, slip.querySelector("a")!.getAttribute("href")]),
    ["ไฟล์พร้อมแล้ว", "ดาวน์โหลด", `/clip/${clip.id}`]);
  assert.deepEqual(await given(), [], "no file is pushed on another page");
  await page.click(".pk-slip a");
  await fileState(page, "started");
  assert.deepEqual((await given()).map(({ url }) => url), [videoUrl]);
  await leave();
  await page.waitForSelector("[data-clip-page=other]");
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByType("resource").some(({ name }) => name.endsWith("/api/videos/jobs/active")));
  await land(page);
  assert.equal(await page.$(".pk-slip"), null, "it is no news any more");
  await page.evaluate((to) => (window as unknown as { __go: (to: string) => void }).__go(to), `/clip/${clip.id}`);
  await fileState(page, "ready");
  assert.equal((await given()).length, 1);
  await close();
});

check("the net drops at the press: a sentence, and the press after it gives one file", async () => {
  let cut = true;
  const { page, clip, given, close } = await opened({ visit: { netErrors: true, before: ({ method, path }) => (cut && method === "POST" && path === "/api/videos/jobs" ? "cut" : null) } });
  await press(page, GET_FILE);
  await fileState(page, "failed");
  cut = false;
  await press(page, "ลองอีกครั้ง");
  const { videoUrl } = await server.finish((await newJob(clip, "export")).id);
  await fileState(page, "started");
  assert.deepEqual([(await given()).map(({ url }) => url), (await server.jobsOf(clip)).length], [[videoUrl], 1]);
  await close();
});

check("a phone: the file, the share sheet and TikTok's own sounds are offered", async () => {
  const { page, clip, given, close } = await opened({ setup: { tiktokSound: true }, visit: { size: PHONE, shares: true } });
  const { videoUrl } = await download(page, clip);
  await page.waitForFunction(() => document.querySelector("[data-file-state]")!.textContent!.includes("แชร์หรือเก็บลงรูปภาพ"));
  await says(page, ["อยู่ในแอปไฟล์ โฟลเดอร์ดาวน์โหลด"]);
  await sizes(page, "startedWithAllLinks");
  await page.setViewport({ width: PHONE[0], height: PHONE[1] });
  await press(page, "ไฟล์สำหรับใส่เสียงใน TikTok");
  assert.deepEqual((await given()).map(({ url }) => url), [videoUrl, videoUrl.replace(".mp4", "-tiktok-nobgm.mp4")]);
  await close();
});

// ── The clip itself ────────────────────────────────────────────────────────

const film = (page: Page) => page.evaluate(() => {
  const { currentTime, paused, muted } = document.querySelector("video")!;
  return { currentTime, paused, muted };
});

check("the sound: heard from the beginning, a press on a row leads there, and it can be turned off", async () => {
  const { page, close } = await opened();
  await wind(page, 6_000);
  assert.equal((await film(page)).muted, true);
  await press(page, "เปิดเสียง");
  await page.waitForFunction(() => { const film = document.querySelector("video")!; return !film.paused && !film.muted && film.currentTime > 0 && film.currentTime < 5; });
  await press(page, "ปิดเสียง");
  await page.waitForFunction(() => document.querySelector("video")!.muted);
  await page.evaluate(() => document.querySelectorAll<HTMLElement>(".cl-rows button")[1].click());
  await page.waitForFunction((from) => { const film = document.querySelector("video")!; return !film.paused && !film.muted && film.currentTime * 1_000 >= from; }, {}, sampleSession().rows[1].startMs);
  await close();
});

check("words from another visit that never reached the server are offered, not lost", async () => {
  const { page, person, clip, close } = await opened();
  await keepsUnsavedWords(page, person, clip);
  await page.reload();
  await clipState(page, "ready");
  await says(page, [READY, "พบการแก้ไขซับที่ยังไม่ได้ส่งออก", "กู้คืนข้อความและสไตล์ซับที่แก้ค้างไว้ได้"], [UNSAVED]);
  await sizes(page, "newerSubtitlesHere");
  await press(page, "กู้คืนการแก้ไข");
  await page.waitForFunction((wanted) => document.querySelector(".cl-rows button span")!.textContent!.replace(/\s+/g, "").includes(wanted), {}, tight(UNSAVED));
  const { burn } = await download(page, clip);
  assert.ok(burned(burn).startsWith(tight(UNSAVED)));
  await close();
});

// ── Addresses ──────────────────────────────────────────────────────────────

check("an address that is no finished clip: the waiting page or the editor, and nothing was written or shown as gone", async () => {
  const person = await server.person();
  for (const [status, to] of [["processing", "/making/"], ["failed", "/making/"], ["canceled", "/video-editor"]] as const) {
    const clip = await server.clip(person, { status });
    const states: string[] = [];
    const { page, requests, close } = await visit(person, clip.id);
    await page.waitForFunction((start) => location.pathname.startsWith(start), {}, to);
    states.push(...await page.$$eval("[data-clip-state]", (all) => all.map((one) => one.getAttribute("data-clip-state")!)));
    assert.deepEqual(states.filter((state) => state !== "loading"), [], status);
    assert.deepEqual(requests.filter(({ method, path }) => method !== "GET" && path !== "/api/telemetry"), [], `${status}: nothing is written`);
    const reads = requests.map(({ path }) => path).filter((path) => path.includes(clip.id) || path.includes(clip.baseJobId));
    // On the editor's address this stage draws another frame around the same page, and the gate begins once more.
    if (to === "/making/") assert.deepEqual(reads, [`/api/editor-projects/${clip.id}`, `/api/videos/jobs/${clip.baseJobId}`], `${status}: only the gate asks about it`);
    await close();
  }
});

check("the clip cannot be read for a moment: ลองอีกครั้ง opens it", async () => {
  let broken = true;
  const { page, clip, close } = await opened({ state: "load_failed", visit: {
    netErrors: true, before: ({ path }) => (broken && path.startsWith("/api/editor-projects/") ? { status: 500, body: { error: "internal_error" } } : null),
  } });
  broken = false;
  await press(page, "ลองอีกครั้ง");
  await clipState(page, "ready");
  await download(page, clip);
  await close();
});

check("no net: the main button waits, and works again when the net is back", async () => {
  const { page, clip, close } = await opened();
  const line = (on: boolean) => page.evaluate((there) => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => there });
    window.dispatchEvent(new Event(there ? "online" : "offline"));
  }, on);
  await line(false);
  await page.waitForFunction(() => document.querySelector(".cl-file .pk-go")!.textContent!.includes("รอเน็ตกลับมา"));
  await line(true);
  await page.waitForFunction((words) => document.querySelector(".cl-file .pk-go")!.textContent!.includes(words), {}, GET_FILE);
  await download(page, clip);
  await close();
});

check("nothing was asked of the outside", async () => {
  assert.deepEqual(server.outside, []);
});

process.on("exit", () => { void server.stop(); });
await finish();
