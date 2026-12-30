/**
 * Run with node --conditions=react-server --import tsx scripts/verify-timeline-export.mts
 * The real editor session, job routes and worker on a disposable studio. Only the browser handoff is intercepted.
 * CLIP_SHOTS selects the folder for pictures, CLIP_ONLY selects checks by name.
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { PICTURES_LATER } from "../src/app/(dashboard)/video-editor/_v2/timeline/types";
import { RERENDER_SKIP_RATE_PER_HOUR, tryConsumeRerenderRate } from "../src/lib/rerender-skip-budget";
import { land, openHarness, shoot, type Answerer, type Request } from "./clip-browser-harness.mts";
import type { StudioClip } from "./clip-studio-server.ts";
import { NO_FONTS, TIMELINE_SIZES } from "./timeline-browser-harness.mts";
import { CLIP, openTimelineStudio } from "./timeline-studio-harness.mts";

// The plain body below has no phone slot or legacy shell. Give both their real parts on a second surface.
const screens = await openHarness({
  frame: true, stubs: NO_FONTS,
  view: `
import { usePathname } from "next/navigation";
import { EditorV2Shell } from "./src/app/(dashboard)/video-editor/_v2/EditorV2Shell";
import { TimelineEditorPage, PARTS } from "./src/app/(dashboard)/video-editor/_v2/timeline/TimelineEditorPage";
import { TopBar } from "./src/app/(dashboard)/video-editor/_v2/timeline/TopBar";
import { ClipStage } from "./src/app/(dashboard)/video-editor/_v2/timeline/ClipStage";
import { PhoneEditor } from "./src/app/(dashboard)/video-editor/_v2/timeline/phone/PhoneEditor";
import { Notices } from "./src/app/(dashboard)/video-editor/_v2/timeline/Notices";
Object.assign(PARTS, { TopBar, ClipStage: (props) => { window.clip = props.session; return <ClipStage {...props} />; }, PhoneEditor, Notices: (props) => {
  window.model = props.model;
  return <Notices {...props} />;
} });
const View = ({ props }) => {
  const path = usePathname();
  const id = new URLSearchParams(location.search).get("projectId");
  return <div data-clip-page="export" className="flex min-h-0 flex-1 flex-col">
    {path === "/video-editor" && (props.legacy ? <EditorV2Shell savePictures /> : <TimelineEditorPage projectId={id} onLeave={() => {}} />)}
  </div>;
};`,
});
const { studio, harness, check, until, visit, act, saved, choose, command, undo, redo, texts, addressOf } = await openTimelineStudio({ charges: true });
const MUSIC = { ...CLIP, config: { bgmFile: "/music/calm.mp3", bgmVolume: 0.3 } };
const AUTO = { ...CLIP, draft: { autoExportAfterPreview: true } };
const file = ".te-file";
const main = ".te-file-main";
const toggle = '[role="switch"]';
const open = (page: Page) => act(page, (m) => m.exporting.open());
const start = (page: Page) => act(page, (m) => m.exporting.start.run());
const step = (page: Page, name: string) => until(page, (wanted) => window.model?.exporting.state.step === wanted, name);
const words = (page: Page) => page.$eval(file, (el) => (el as HTMLElement).innerText);
const jobs = (requests: Request[]) => requests.filter((r) => r.method === "POST" && r.path === "/api/videos/jobs");
const give = () => {
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download) return click.call(this);
    sessionStorage.setItem("downloads", JSON.stringify([...JSON.parse(sessionStorage.getItem("downloads") ?? "[]"), [this.getAttribute("href"), this.download]]));
  };
  window.open = (url) => { sessionStorage.setItem("schedule", String(url)); return null; };
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => sessionStorage.setItem("pack", text) } });
};
async function observe(page: Page) {
  await page.evaluateOnNewDocument(give);
  await page.evaluate(give);
}
const downloads = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem("downloads") ?? "[]") as [string, string][]);
async function charged(clip: StudioClip) {
  const userId = clip.userId;
  const { minutesUsed, usageCount } = await studio.prisma.user.findUniqueOrThrow({ where: { id: userId } });
  assert.deepEqual([minutesUsed, usageCount, await studio.prisma.creditLedger.count({ where: { userId } })], [0, 0, 0]);
}
async function screen(clip: StudioClip, size: readonly [number, number], legacy = false, answer: Answerer = clip.answer) {
  const opened = await screens.open("ready", { size, netErrors: true, props: { legacy }, answer });
  await studio.serveMedia(opened.page);
  await observe(opened.page);
  await opened.page.evaluate((to) => window.__go(to), addressOf(clip));
  if (!legacy) {
    await until(opened.page, () => !!window.model);
    await land(opened.page);
  }
  return opened;
}

async function measure(page: Page, state: string, name = state) {
  await step(page, state);
  await land(page);
  const failures = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".te-file")!;
    const bad: string[] = [];
    const size = innerWidth < 1024 ? 44 : 40;
    if (document.documentElement.scrollWidth > innerWidth || root.scrollWidth > root.clientWidth) bad.push("overflow");
    for (const el of root.querySelectorAll<HTMLElement>("*")) {
      if (!el.getClientRects().length || el.closest("[hidden]")) continue;
      const { width, height, left, right } = el.getBoundingClientRect();
      if (el.matches("button,a") && (width < size || height < size || left < 0 || right > innerWidth)) bad.push(el.outerHTML.slice(0, 100));
      if (el.innerText && parseFloat(getComputedStyle(el).fontSize) < 16) bad.push(el.innerText);
    }
    return bad;
  });
  assert.deepEqual(failures, [], state);
  if ([1440, 390].includes(page.viewport()!.width)) await shoot(page, "export-" + name);
}

for (const size of TIMELINE_SIZES) check(`export layout and keyboard at ${size[0]}`, async () => {
  const clip = await studio.clip(MUSIC);
  const { page, close } = await screen(clip, size);
  const opener = size[0] >= 1024 ? ".te-go" : ".te-ph-go";
  await page.focus(opener);
  await page.keyboard.press("Enter");
  await measure(page, "ask");
  assert.match(await words(page), /ไฟล์ปกติ มีเพลง/);
  assert.match(await words(page), /ส่งออกซ้ำฟรี/);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  assert.equal(await page.$eval(file + " " + toggle, (el) => el.getAttribute("aria-checked")), "true");
  await page.keyboard.press("Tab");
  assert.ok(await page.$(main + ":focus"));
  await page.keyboard.press("Tab");
  assert.ok(await page.$(".te-file-heading button:focus"));
  await page.keyboard.press("Escape");
  await land(page);
  assert.ok(await page.$(opener + ":focus"));
  if (size[0] === 390 || size[0] === 1440) {
    await act(page, (m) => m.words.setText(2, ""));
    await start(page);
    await measure(page, "empty-caption");
    assert.match(await words(page), /มีซับที่ยังว่างอยู่/);
    assert.equal(await act(page, (m) => m.selection?.id), await act(page, (m) => m.rows.captions.cards[2].id));
    await page.click(main);
    await act(page, (m) => m.words.setText(2, "ฝนตก"));
    await act(page, (m) => m.picture.transitionDefault.set("cut"));
    await saved(page);
    clip.rest();
    await start(page);
    await measure(page, "pictures");
    assert.match(await words(page), /กำลังใส่ภาพใหม่ก่อน ใช้เวลาไม่กี่นาที/);
    await until(page, () => !window.model.picture.settings.available);
    await act(page, (m) => m.words.setText(2, "ฝนตกหนัก"));
    clip.go();
    await step(page, "ask");
    assert.match(await words(page), /มีการแก้คลิป เริ่มส่งออกใหม่ได้เลย/);
    assert.equal((await clip.jobs("export")).length, 0);
    clip.rest();
    await page.focus(main);
    await page.keyboard.press("Enter");
    await until(page, () => window.model.exporting.state.step === "making" && window.model.save.state === "saved");
    await page.keyboard.press("Escape");
    await until(page, (selector) => !!document.querySelector(selector)?.textContent?.includes("กำลังส่งออก"), opener);
    await page.click(opener);
    await measure(page, "making");
    clip.breaks("ffmpeg exited with code 1");
    clip.go();
    await measure(page, "failed");
    assert.match(await words(page), /ทำไฟล์ไม่ได้ ลองอีกครั้งนะ/);
    clip.breaks(null);
    await page.click(main);
    await measure(page, "ready");
    assert.match(await words(page), /เริ่มดาวน์โหลดแล้ว/);
    assert.equal((await downloads(page)).length, 1);
    await act(page, (m) => m.words.setText(2, "แดดออก"));
    await measure(page, "ask", "changed");
    await act(page, (m) => m.picture.transitionDefault.set("dissolve"));
    for (let i = 0; i < RERENDER_SKIP_RATE_PER_HOUR; i++) tryConsumeRerenderRate(clip.userId);
    await start(page);
    await measure(page, "pictures-later");
    assert.ok((await words(page)).includes(PICTURES_LATER));
    await page.keyboard.press("Escape");
    await page.waitForSelector('[data-notice-id="pictures-later"]');
    await charged(clip);
  }
  await close();
});

const PRESENTER = { ...CLIP, preview: {
  avatarModel: "presenter-1", avatarMode: "bookend", avatarVideoUrl: "/create/tips/small.mp4",
  compositeBaseUrl: "/create/doodle/small.mp4", avatarIntroSecs: 5, avatarTailSecs: 0,
} };
async function beginPlacement(page: Page) {
  await choose(page, "presenter", 0);
  await command(page, "presenter-place");
  await page.focus("[data-te-presenter-tool] input[type=range]");
  await page.keyboard.press("ArrowRight");
  await page.focus("[data-te-presenter-tool] button:last-child:not([title])");
  await page.keyboard.press("Enter");
}
async function placePresenter(page: Page) {
  await beginPlacement(page);
  await until(page, () => !window.model.presenter?.open);
}

function presenterAnswer(clip: StudioClip, wait?: Promise<void>): Answerer {
  return async request => {
    if (request.path === "/api/heygen/composite") await wait;
    const reply = await clip.answer(request);
    if (request.path === "/api/heygen/composite" && reply) {
      // Like the real composite route, mark its new URL as paid by the original render.
      const { videoUrl } = reply.body as { videoUrl: string };
      await studio.prisma.chargedClip.create({ data: { userId: clip.userId, outputUrl: videoUrl } });
    }
    return reply;
  };
}

async function placing() {
  const clip = await studio.clip(PRESENTER);
  const { promise, resolve } = Promise.withResolvers<void>();
  const opened = await screen(clip, [1280, 720], false, presenterAnswer(clip, promise));
  return { ...opened, clip, finish: async () => {
    resolve();
    await until(opened.page, () => !document.querySelector("[data-te-presenter-tool] input:disabled"));
    await land(opened.page);
  } };
}

for (const answer of ["keepMine", "takeNewest"] as const) check("placement during conflict " + answer, async () => {
  const { clip, page, close, finish } = await placing();
  const other = await visit(clip);
  await beginPlacement(page);
  await act(other.page, m => m.headline.set({ enabled: true, headline: "ของอีกหน้าต่าง" }));
  await saved(other.page);
  await other.close();
  await act(page, m => m.headline.set({ enabled: true, headline: "ของฉัน" }));
  await until(page, () => !!window.model.conflict);
  const before = await page.evaluate(() => window.clip.changes);
  await finish();
  assert.equal(await act(page, m => m.history.undo.available), true, "keep history until this placement can be applied");
  assert.notEqual(await act(page, m => m.said?.words), "ย้ายพิธีกรแล้ว");
  await act(page, (m, choice) => m.conflict![choice](), answer);
  await until(page, () => !window.model.conflict && !window.model.presenter?.open);
  await saved(page);
  await start(page);
  await step(page, "ready");
  assert.match((clip.burns()[0] as { videoUrl: string }).videoUrl, /placed-/);
  assert.equal(await act(page, m => m.said?.words), "ย้ายพิธีกรแล้ว");
  assert.equal(await page.evaluate(() => window.clip.changes), before + 1);
  assert.equal(await act(page, m => m.history.undo.available), false);
  await charged(clip);
  await close();
});

for (const what of ["export", "automatic", "job", "film"]) check("placement in progress blocks " + what, async () => {
  const { clip, page, close, finish, requests } = await placing();
  if (what === "export" || what === "job") {
    await act(page, (m, src) => m.picture.choose(1, { kind: "stock", src, keyword: "ข่าว", clipDuration: 7 }), clip.stock("news"));
    await saved(page);
  }
  await beginPlacement(page);
  if (what === "job" || what === "film") {
    // A replacement can still arrive independently of the export button.
    if (what === "job") await page.evaluate(() => window.clip.editor.putPicturesIn());
    else await page.evaluate(() => window.clip.editor.setBaseUrl("/create/tips/small.mp4"));
    await land(page);
    const newer = await page.evaluate(() => window.clip.editor.baseUrl);
    assert.doesNotMatch(newer, /base-/);
    await finish();
    assert.equal(await page.evaluate(() => window.clip.editor.baseUrl), newer);
    assert.equal(requests.some(r => r.method === "PATCH" && r.path.startsWith("/api/videos/jobs/")), false);
    assert.match(await act(page, m => m.said?.words ?? ""), /คลิป.*เปลี่ยน.*ลอง/);
  } else {
    if (what === "automatic") await page.evaluate(() => window.clip.project.setAutoExportAfterPreview(true));
    else {
      await page.focus(".te-go");
      await page.keyboard.press("Enter");
      await land(page);
      if (await page.$(main)) await page.click(main);
      await start(page);
    }
    await land(page);
    const locked = await act(page, m => ({ available: m.exporting.start.available, reason: m.exporting.start.reason, open: m.exporting.isOpen }));
    const tooltip = await page.$eval(".te-go", button => button.getAttribute("title"));
    await finish();
    assert.equal(jobs(requests).length, 0);
    assert.equal(locked.available, false);
    assert.match(locked.reason ?? "", /พิธีกร/);
    assert.equal(tooltip, locked.reason);
    assert.equal(locked.open, false);
    assert.equal(await act(page, m => m.exporting.start.available), true);
    if (what === "export") {
      await start(page);
      await step(page, "ready");
      assert.match((clip.burns()[0] as { videoUrl: string }).videoUrl, /recomp-/);
    }
    await charged(clip);
  }
  await close();
});

check("failed placement releases export and opening the box closes the idle tool", async () => {
  const clip = await studio.clip(PRESENTER);
  const { page, close } = await screen(clip, [1280, 720], false, request =>
    request.path === "/api/heygen/composite" ? { status: 500, body: { error: "ลองอีกครั้ง" } } : clip.answer(request));
  await beginPlacement(page);
  await until(page, () => !!document.querySelector("[data-te-presenter-tool] input:enabled"));
  assert.equal(await act(page, m => m.exporting.start.available), true);
  await page.click(".te-go");
  await land(page);
  assert.equal(await act(page, m => m.presenter?.open), null);
  assert.equal(await act(page, m => m.exporting.isOpen), true);
  assert.equal((await clip.jobs("export")).length, 0);
  await close();
});

for (const size of [[1280, 720], [390, 844]] as const) check(`presenter placement retires the last file at ${size[0]}`, async () => {
  const clip = await studio.clip(PRESENTER);
  const { page, close } = await screen(clip, size, false, presenterAnswer(clip));
  await act(page, m => m.words.setText(1, "ฝากไว้"));
  await saved(page);
  await open(page);
  await page.click(main);
  await step(page, "ready");
  assert.match(await words(page), /ดาวน์โหลดอีกครั้ง/);
  await page.keyboard.press("Escape");
  await placePresenter(page);
  await open(page);
  assert.doesNotMatch(await words(page), /ดาวน์โหลดอีกครั้ง|ตั้งเวลาโพสต์/);
  assert.equal(await act(page, m => m.exporting.state.step), "ask");
  assert.deepEqual(await act(page, m => [m.history.undo.available, m.history.redo.available]), [false, false]);
  await page.click(main);
  await step(page, "ready");
  const files = await downloads(page);
  assert.equal(files.length, 2);
  assert.notEqual(files[0][0], files[1][0]);
  assert.equal((await clip.jobs("export")).length, 2);
  assert.match((clip.burns()[1] as { videoUrl: string }).videoUrl, /placed-/);
  await page.keyboard.press("Escape");
  await act(page, m => m.words.setText(1, "หลังย้าย"));
  await undo(page);
  assert.equal((await texts(page))[1], "ฝากไว้");
  assert.equal(await act(page, m => m.history.undo.available), false);
  await charged(clip);
  await close();
});

check("old editor switches to ExportedView", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await screen(clip, [1440, 900], true);
  await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some((button) => button.innerText.includes("ส่งออกวิดีโอ") && !button.disabled));
  await page.evaluate(() => Array.from(document.querySelectorAll("button")).find((button) => button.innerText.includes("ส่งออกวิดีโอ"))!.click());
  await until(page, () => document.body.innerText.includes("ส่งออกสำเร็จ") && document.body.innerText.includes("แก้ซับต่อ"));
  assert.equal(await page.$(".te-file"), null);
  assert.equal((await clip.jobs("export")).length, 1);
  await close();
});

check("two exports keep the selected card, time and undo/redo history, even while the box is closed", async () => {
  const clip = await studio.clip(CLIP);
  const { page, requests, close } = await visit(clip);
  await observe(page);
  await choose(page, "captions", 2);
  await act(page, (m) => m.transport.seek(3600));
  const position = () => act(page, (m) => [m.selection, m.transport.clock.now(), m.history.undo.available, m.history.redo.available]);
  for (const [index, text] of ["แมวตัวแรก", "แมวตัวถัดไป"].entries()) {
    await act(page, (m, change) => m.words.setText(change.index, change.text), { index, text });
    await saved(page);
    await open(page);
    await step(page, "ask");
    assert.match(await words(page), /ไฟล์ปกติ ไม่มีเพลง/);
    assert.equal(await page.$(file + " " + toggle), null);
    const before = await position();
    clip.rest();
    await act(page, (m) => { m.exporting.start.run(); m.exporting.start.run(); });
    await until(page, () => window.clip.latestFile?.state === "making");
    await page.keyboard.press("Escape");
    assert.equal(await act(page, (m) => m.exporting.isOpen), false);
    await start(page);
    assert.equal(jobs(requests).length, index + 1);
    clip.go();
    await step(page, "ready");
    await until(page, (n) => JSON.parse(sessionStorage.getItem("downloads") ?? "[]").length === n, index + 1);
    assert.deepEqual(await position(), before);
    assert.equal((await texts(page))[index], text);
    assert.equal(await act(page, (m) => m.exporting.isOpen), false);
    await open(page);
    await page.keyboard.press("Escape");
    await saved(page);
    await page.evaluate(() => { window.models.clear(); window.models.add(window.model); });
    for (const ms of [3300, 3500, 3700]) await act(page, (m, time) => m.transport.seek(time), ms);
    assert.equal(await page.evaluate(() => new Set(Array.from(window.models, (m) => m.exporting)).size), 1, "one export object during playback");
  }
  assert.equal(clip.burns().length, 2);
  assert.equal(new Set((await downloads(page)).map(([url]) => url)).size, 2);
  await undo(page);
  assert.equal((await texts(page))[0], "แมวตัวแรก");
  assert.notEqual((await texts(page))[1], "แมวตัวถัดไป");
  await undo(page);
  assert.notEqual((await texts(page))[0], "แมวตัวแรก");
  await redo(page);
  await redo(page);
  assert.deepEqual((await texts(page)).slice(0, 2), ["แมวตัวแรก", "แมวตัวถัดไป"]);
  // Redo restores exactly what was exported.
  await step(page, "ready");
  await charged(clip);
  await close();
});

// An agent looked at the clip and gave it no headline. A clip nobody decided anything about gets one by itself.
const NO_HEADLINE: [string, (clip: StudioClip) => Promise<void>, boolean][] = [
  ["an agent's words", (clip) => clip.agent((draft) => { draft.captions[0].text = "คำของเอเจนต์"; }), false],
  ["an agent's picture", (clip) => {
    const src = clip.stock("news");
    return clip.agent((draft) => { draft.windowEdits = [{ index: 3, src, keyword: "news", clipDuration: 7, replacementKind: "stock" }]; });
  }, false],
  ["nothing decided yet", async () => {}, true],
];
for (const place of ["detailed", "clip"] as const) for (const [name, edit, wanted] of NO_HEADLINE) check(`headline over two exports in one visit, ${place}: ${name}`, async () => {
  const clip = await studio.clip(CLIP);
  await edit(clip);
  const { page, close } = await visit(clip, { open: false });
  await observe(page);
  if (place === "clip") {
    await page.evaluate((to) => window.__go(to), addressOf(clip).replace("/video-editor?", "/clip-page?"));
    await until(page, () => !!document.querySelector("[data-clip-page=clip]") && window.clip?.status === "ready");
  } else await until(page, () => window.clip?.status === "ready");
  // Every state the page is drawn in, also one that stands for a moment only.
  await page.evaluate(() => {
    let session = window.clip;
    const seen = new Set<boolean>([session.headline.enabled]);
    Object.assign(window, { headlines: seen });
    Object.defineProperty(window, "clip", { configurable: true, get: () => session, set: (next) => { session = next; if (next.status === "ready") seen.add(next.headline.enabled); } });
  });
  const inFile = () => /"headline":/.test(JSON.stringify(clip.burns().at(-1)));
  for (const [index, words] of ["คำแรกของฉัน", "คำที่สองของฉัน"].entries()) {
    await page.evaluate((given) => {
      const { captions, overrides, setWords } = window.clip;
      setWords({ captions: captions.map((card, at) => (at === given.index ? { ...card, text: given.words } : card)), overrides });
    }, { index, words });
    await until(page, (given) => window.clip.captions[given.index].text === given.words, { index, words });
    const result = await page.evaluate(() => window.clip.exportNow({ picturesConfirmed: true }));
    assert.equal(result.ok, true, JSON.stringify(result));
    await until(page, (jobId) => window.clip.latestFile?.state === "ready" && window.clip.latestFile.jobId === jobId, (result as { jobId: string }).jobId);
    await land(page);
    assert.equal(clip.burns().length, index + 1);
    assert.equal(inFile(), wanted, `file ${index + 1}`);
  }
  assert.deepEqual(await page.evaluate(() => [...(window as unknown as { headlines: Set<boolean> }).headlines]), [wanted], "it never came or went");
  await close();
});

check("progress in the closed button and reopened box, reloading during a job and after the download", async () => {
  const clip = await studio.clip(CLIP);
  clip.rest();
  const { page, requests, again, close } = await visit(clip);
  await observe(page);
  await start(page);
  await until(page, () => window.clip.latestFile?.state === "making");
  await saved(page);
  const [job] = await clip.jobs("export");
  await studio.prisma.videoJob.update({ where: { id: job.id }, data: { progress: 41 } });
  await again();
  await until(page, () => window.model.exporting.state.step === "making" && window.model.exporting.state.percent === 41);
  const polls = () => requests.filter((r) => r.path.endsWith("/" + job.id)).length;
  const polled = async (times: number) => {
    const before = polls();
    for (let i = 0; i < 80 && polls() < before + times; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(polls() >= before + times);
  };
  // By then the page has worked out whether the file still is this clip.
  await polled(1);
  await page.evaluate(() => { window.models.clear(); window.models.add(window.model); });
  await polled(3);
  assert.equal(await page.evaluate(() => new Set([...window.models].map((m) => m.exporting)).size), 1);
  await start(page);
  await open(page);
  assert.match(await words(page), /41%/);
  await page.click(main);
  assert.equal(await act(page, (m) => m.said?.words), "กำลังทำไฟล์อยู่");
  clip.go();
  await step(page, "ready");
  await until(page, () => window.model.exporting.handedOver);
  await until(page, (box) => document.querySelector<HTMLElement>(box)?.innerText.includes("เริ่มดาวน์โหลดแล้ว") ?? false, file);
  assert.equal((await downloads(page)).length, 1);
  await again();
  await until(page, () => window.clip.latestFile?.state === "ready");
  await open(page);
  await step(page, "ready");
  await land(page);
  assert.equal(await page.$eval(".te-file h2", (heading) => heading.textContent), "ไฟล์พร้อมแล้ว");
  assert.equal((await downloads(page)).length, 1);
  assert.equal(jobs(requests).length, 1);
  await close();
});

for (const from of ["handed", "asked", "asked unchanged"]) check("clip page without a receipt: " + from, async () => {
  const clip = await studio.clip(CLIP);
  if (from === "asked unchanged") await clip.agent((draft) => { draft.captions[0].text = "คำก่อนส่งออก"; });
  const { page, again, close } = await visit(clip, { open: false });
  await observe(page);
  const address = (to: string) => page.evaluate((url) => history.replaceState(null, "", url), to);
  if (from !== "handed") clip.rest();
  await address(`/clip/${clip.id}`);
  await page.reload();
  await page.waitForSelector('[data-file-state="ready"] .pk-go');
  await page.click('[data-file-state="ready"] .pk-go');
  await until(page, (state) => Object.entries(localStorage).some(([key, data]) =>
    key.startsWith("studio-asked-files:") && JSON.parse(data)[0]?.state === state), from === "handed" ? "handed" : "asked");
  assert.equal((await downloads(page)).length, from === "handed" ? 1 : 0);
  // Edit through the ordinary clip session before entering the detailed editor.
  if (from !== "asked unchanged") {
    await address(addressOf(clip).replace("/video-editor?", "/clip-page?"));
    await again();
    await page.evaluate(() => {
      const { captions, overrides } = window.clip;
      window.clip.setWords({ captions: captions.with(0, { ...captions[0]!, text: "แก้จากหน้าคลิป" }), overrides });
    });
    await until(page, () => window.clip.save === "saved" && window.clip.draftRevision !== null);
    assert.ok(await clip.draft());
  }
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith("timeline-order:"))), false);
  await address(addressOf(clip));
  await again();
  if (from !== "handed") {
    await step(page, "making");
    if (from === "asked unchanged") assert.ok(await clip.draft(), "the ordered draft still stands during rendering");
    clip.go();
    await until(page, () => window.model.exporting.handedOver);
    if (from === "asked unchanged") await until(page, () => window.clip.draftRevision === null);
  }
  await open(page);
  // A pending request is handed over once, but without a receipt it cannot be offered again.
  assert.equal(await act(page, m => m.exporting.state.step), "ask");
  if (from !== "asked unchanged") {
    assert.equal((await texts(page))[0], "แก้จากหน้าคลิป");
    assert.match(await words(page), /เริ่มส่งออก/);
    assert.equal((await words(page)).includes("มีการแก้คลิป"), from === "asked");
  }
  assert.equal((await downloads(page)).length, 1);
  await again();
  await open(page);
  assert.equal(await act(page, (m) => m.exporting.state.step), "ask");
  assert.equal((await downloads(page)).length, 1);
  await close();
});

/** The changes of round 2, each as one press. Movement needs ffprobe: verify-timeline-round2-session.mts has it. */
const ROUND_2 = ["voice", "headline time", "whole clip", "split", "joint", "delete"] as const;
async function round2(page: Page, what: string) {
  if (what === "voice") await act(page, (m) => m.music.voiceVolume!.set(1.5));
  if (what === "headline time") await act(page, (m) => m.headline.set({ startMs: 5_000 }));
  if (what === "whole clip") await act(page, (m) => m.headline.wholeClip!.set(true));
  if (what === "joint") await act(page, ({ drag }) => { drag.start(); drag.change({ row: "pictures", leftIndex: 1, timeMs: 5_500 }); drag.commit(); });
  if (what === "split") {
    await choose(page, "pictures", 1);
    await act(page, (m) => m.transport.seek(4_500));
    assert.equal(await command(page, "picture-split"), null);
  }
  if (what === "delete") {
    await choose(page, "pictures", 3);
    assert.equal(await command(page, "picture-delete"), null);
  }
}

for (const edit of [...ROUND_2, "nothing"]) check("receipt of round 2: " + edit, async () => {
  const clip = await studio.clip(CLIP);
  const { page, again, close } = await visit(clip);
  await observe(page);
  await act(page, (m) => m.headline.set({ enabled: true, headline: "แมวครองโลก", durationMs: 4_000, timeChosen: true }));
  // What is in the file already: the receipt must know it again after a reload.
  if (edit === "nothing") for (const one of ROUND_2) if (one !== "whole clip") await round2(page, one);
  await saved(page);
  await start(page);
  await until(page, () => window.model.exporting.handedOver);
  // After an export with another voice level the page goes on saying that it saves, though nothing is left to save.
  if (edit !== "nothing") await saved(page);
  await again();
  await step(page, "ready");
  if (edit !== "nothing") {
    await round2(page, edit);
    await step(page, "ask");
    await saved(page);
    await again();
    await until(page, () => window.clip.latestFile?.state === "ready");
    await land(page);
    assert.equal(await act(page, (m) => m.exporting.state.step), "ask", "nor after a reload");
  }
  assert.equal((await downloads(page)).length, 1);
  assert.equal((await clip.jobs("export")).length, 1);
  await charged(clip);
  await close();
});

for (const edit of ["headline", "logo", "music", "look", "placement", "captions", "name", "tail", "picture"]) {
  check("receipt after another browser edits " + edit, async () => {
    const clip = await studio.clip(edit === "placement" ? PRESENTER : CLIP);
    const { page, again, close } = await visit(clip);
    await observe(page);
    await start(page);
    await until(page, () => window.model.exporting.handedOver);
    await saved(page);
    await page.evaluate(() => window.__go("/away"));
    const other = await visit(clip, { film: "desktop" });
    if (edit === "placement") {
      const before = await other.page.evaluate(() => window.clip.changes);
      await placePresenter(other.page);
      assert.equal(await other.page.evaluate(() => window.clip.changes), before + 1);
    } else if (edit === "logo") {
      await act(other.page, m => m.logo.file.upload(new File(["x"], "logo.png", { type: "image/png" })));
      await until(other.page, () => !!window.model.logo.value);
    } else await act(other.page, (m, what) => {
      if (what === "headline") m.headline.set({ enabled: true, headline: "หัวข้อใหม่" });
      if (what === "music") m.music.set({ track: "/music/calm.mp3", volume: .35 });
      if (what === "look") m.subtitle.set({ fontSize: 77 });
      if (what === "captions") m.words.setText(1, "แก้คำ");
      if (what === "name") m.setName("ชื่อใหม่");
      if (what === "tail") m.picture.setTailHoldMs(2000);
      if (what === "picture") m.picture.transitionDefault.set("cut");
    }, edit);
    await saved(other.page);
    const placed = edit === "placement" ? await other.page.evaluate(() => window.clip.editor.baseUrl) : null;
    if (placed) assert.equal(JSON.parse((await clip.jobs("create"))[0].outputJson!).videoUrl, placed);
    await other.close();
    await page.evaluate(url => history.replaceState(null, "", url), addressOf(clip));
    await again();
    await until(page, () => window.clip.latestFile?.state === "ready");
    await saved(page);
    if (placed) assert.equal(await page.evaluate(() => window.clip.editor.baseUrl), placed, "reloading keeps the saved placement");
    if (edit === "name") assert.equal(await act(page, m => m.name), "ชื่อใหม่");
    if (edit === "headline") assert.equal(await act(page, m => m.headline.value.headline), "หัวข้อใหม่");
    await act(page, m => { m.panel.open("subtitle"); m.view.setZoom(.7); });
    await open(page);
    const current = edit === "name";
    assert.equal(await act(page, m => m.exporting.state.step), current ? "ready" : "ask", edit);
    assert.equal((await words(page)).includes("ดาวน์โหลดอีกครั้ง"), current);
    assert.equal((await words(page)).includes("ตั้งเวลาโพสต์"), current);
    assert.equal((await downloads(page)).length, 1);
    assert.equal((await clip.jobs("export")).length, 1);
    if (edit === "headline") {
      await page.click(main);
      await step(page, "ready");
      assert.equal((await clip.jobs("export")).length, 2);
      const titles = clip.burns().map(burn => (burn as { headlineHook?: { headline: string } }).headlineHook?.headline);
      assert.notEqual(titles[0], "หัวข้อใหม่");
      assert.equal(titles[1], "หัวข้อใหม่");
    }
    assert.equal((await clip.jobs("broll-rerender")).length, 0);
    await charged(clip);
    await close();
  });
}

check("a malformed, incomplete or unrelated receipt cannot reopen a handed file", async () => {
  const clip = await studio.clip(CLIP);
  const { page, again, close } = await visit(clip);
  await observe(page);
  await start(page);
  await until(page, () => window.model.exporting.handedOver);
  await saved(page);
  const [key, raw] = await page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith("timeline-order:"))!);
  const receipt = JSON.parse(raw);
  for (const broken of ["{", { jobId: receipt.jobId }, { jobId: receipt.jobId, draft: null, changed: false }, { ...receipt, fingerprint: "unknown" }, { ...receipt, jobId: "another" }]) {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, typeof broken === "string" ? broken : JSON.stringify(broken)]);
    await again();
    await open(page);
    assert.deepEqual(await act(page, (m) => m.exporting.state), { step: "ask", note: null });
    assert.equal((await downloads(page)).length, 1);
  }
  await close();
});

for (const edit of ["none", "words", "headline"]) check("reload with ordered edits and later " + edit, async () => {
  const clip = await studio.clip(CLIP);
  clip.rest();
  const { page, requests, again, close } = await visit(clip);
  await observe(page);
  await act(page, (m) => m.words.setText(1, "คำในไฟล์"));
  await saved(page);
  await start(page);
  await until(page, () => window.clip.latestFile?.state === "making");
  await act(page, (m) => m.exporting.close());
  await saved(page);
  assert.ok(await clip.draft(), "ordered words wait until the worker completes");
  if (edit === "words") await act(page, (m) => m.words.setText(1, "คำที่แก้ทีหลัง"));
  if (edit === "headline") await act(page, (m) => m.headline.set({ enabled: true, headline: "พาดหัวใหม่" }));
  await saved(page);
  await again();
  await step(page, "making");
  clip.go();
  await until(page, () => window.model.exporting.handedOver);
  await land(page);
  assert.equal((await downloads(page)).length, 1);
  assert.equal(jobs(requests).length, 1);
  // Whether the file is still this clip is worked out a moment after the page has both.
  if (edit === "none") await step(page, "ready");
  else assert.equal(await act(page, (m) => m.exporting.state.step), "ask");
  if (edit === "words") assert.equal((await texts(page))[1], "คำที่แก้ทีหลัง");
  await open(page);
  if (edit !== "none") assert.match(await words(page), /มีการแก้คลิป เริ่มส่งออกใหม่ได้เลย/);
  await again();
  await until(page, () => window.clip.latestFile?.state === "ready");
  await land(page);
  if (edit === "none") await step(page, "ready");
  else assert.equal(await act(page, (m) => m.exporting.state.step), "ask");
  assert.equal((await downloads(page)).length, 1);
  await close();
});

for (const size of [[1440, 900], [390, 844]] as const) check("closed box reports failure and stop at " + size[0], async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await screen(clip, size);
  const strip = '[data-notice-id="export"]';
  async function read(reason: string, sentence: RegExp) {
    await land(page);
    assert.ok(await page.$(strip), reason);
    assert.match(await page.$eval(strip, (el) => el.textContent!), sentence);
    assert.equal(await page.$$eval(strip + " .te-notice-btn", (buttons) => buttons.length), 1);
    await shoot(page, "closed-" + reason);
    await page.click(strip + " .te-notice-btn");
    await land(page);
    assert.equal(await page.$(strip), null);
    assert.match(await words(page), sentence);
  }
  clip.rest();
  await start(page);
  await step(page, "making");
  await page.keyboard.press("Escape");
  await act(page, (m) => m.words.setText(2, "แก้ระหว่างส่งออก"));
  clip.breaks("ffmpeg exited with code 1");
  clip.go();
  await step(page, "failed");
  await read("failed", /ทำไฟล์ไม่ได้/);
  clip.breaks(null);
  await act(page, (m) => m.picture.transitionDefault.set("cut"));
  await until(page, () => window.model.save.state === "saved");
  clip.rest();
  await start(page);
  await until(page, () => !window.model.picture.settings.available);
  await page.keyboard.press("Escape");
  await act(page, (m) => m.words.setText(2, "แก้ระหว่างใส่ภาพ"));
  clip.go();
  await step(page, "ask");
  await read("stopped", /มีการแก้คลิป/);
  assert.equal((await clip.jobs("export")).length, 1);
  await start(page);
  await step(page, "ready");
  await page.keyboard.press("Escape");
  await act(page, (m) => m.words.setText(2, "แก้หลังได้ไฟล์"));
  await step(page, "ask");
  assert.equal(await page.$(strip), null);
  await close();
});

check("a picture order survives reload, then makes and hands over one file", async () => {
  const clip = await studio.clip(MUSIC);
  const { page, requests, again, close } = await visit(clip);
  await observe(page);
  await act(page, (m, src) => m.picture.choose(1, { kind: "stock", src, keyword: "ข่าว", clipDuration: 7 }), clip.stock("news"));
  await saved(page);
  await act(page, (m) => m.exporting.withoutMusicToo!.set(true));
  clip.rest();
  await start(page);
  await until(page, () => window.clip.puttingPicturesIn && window.clip.thenMakeFile);
  await until(page, () => Object.values(localStorage).some((v) => v.includes('"thenMakeFile":true')));
  await again();
  await step(page, "pictures");
  await until(page, () => window.model.exporting.withoutMusicToo?.on === true);
  clip.go();
  await step(page, "ready");
  // A reload before the acknowledgement replays the same idempotent picture request.
  // There must be one picture job besides the base, and exactly one export.
  const sent = jobs(requests).map(({ body }) => body as { mode: string; idempotencyKey: string; mustBeFree?: boolean });
  assert.equal(sent.at(-1)?.mode, "export");
  assert.equal((sent.at(-1) as { subtitleOverlayConfig?: { dualTikTokExport?: boolean } }).subtitleOverlayConfig?.dualTikTokExport, true);
  const pictures = sent.slice(0, -1);
  assert.ok(pictures[0]?.idempotencyKey);
  assert.ok(pictures.every((p) => p.mode === "broll-rerender" && p.mustBeFree && p.idempotencyKey === pictures[0].idempotencyKey));
  assert.deepEqual([(await clip.jobs("create")).length, (await clip.jobs("export")).length], [2, 1]);
  assert.equal((await downloads(page)).length, 1);
  await charged(clip);
  await close();
});

check("order at preview runs once, the wish is cleared before reload", async () => {
  const clip = await studio.clip(AUTO);
  const { page, requests, again, close } = await visit(clip);
  await step(page, "ready");
  await saved(page);
  assert.equal(JSON.parse((await clip.row()).draftJson!).autoExportAfterPreview, false);
  await again();
  await until(page, () => window.clip.latestFile?.state === "ready");
  assert.equal(jobs(requests).length, 1);
  assert.equal(clip.burns().length, 1);
  assert.equal(await act(page, (m) => m.exporting.handedOver), false);
  await charged(clip);
  await close();
});

for (const blocked of ["agent", "empty"]) check("no automatic file over " + blocked, async () => {
  const clip = await studio.clip(AUTO);
  if (blocked === "agent") await clip.agent((draft) => { draft.captions[0].text = "เปลี่ยนคำแล้ว"; });
  else {
    const output = JSON.parse(clip.root.outputJson!);
    output.preview.captions[1].text = "";
    await studio.prisma.videoJob.update({ where: { id: clip.root.id }, data: { outputJson: JSON.stringify(output) } });
  }
  const { page, requests, close } = await visit(clip);
  assert.equal(await page.evaluate(() => window.clip.project.autoExportAfterPreview), true);
  if (blocked === "agent") assert.equal((await texts(page))[0], "เปลี่ยนคำแล้ว");
  else assert.ok((await texts(page)).includes(""));
  await saved(page);
  assert.equal(await act(page, (m) => m.exporting.state.step), "ask");
  assert.deepEqual(jobs(requests), []);
  await close();
});

for (const code of ["stale_revision", "stale_project", "too_many_jobs"]) check("refusal " + code, async () => {
  const clip = await studio.clip(CLIP);
  const busy = code === "too_many_jobs";
  const message = "มีงานค้างอยู่หลายชิ้นแล้ว รอให้เสร็จก่อนค่อยสั่งใหม่";
  const { page, close } = await visit(clip, { netErrors: true, answer: (request) =>
    jobs([request]).length ? { status: busy ? 429 : 409, body: { error: code, message } } : clip.answer(request) });
  await act(page, (m) => { m.exporting.start.run(); m.exporting.close(); });
  await step(page, busy ? "failed" : "ask");
  const expected = busy ? message : "คลิปนี้ถูกแก้จากที่อื่น ดูแล้วกดอีกครั้ง";
  assert.equal(await act(page, (m) => m.notices.find((n) => n.id === "export")?.words), expected);
  await act(page, (m) => m.notices.find((n) => n.id === "export")!.buttons[0].run());
  assert.ok((await words(page)).includes(expected));
  assert.equal((await clip.jobs("export")).length, 0);
  await close();
});

check("late empty caption or offline response gives a notice and reconnect clears it", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  const closedPress = () => act(page, (m) => { m.exporting.start.run(); m.exporting.close(); });
  const strip = () => act(page, (m) => m.notices.find((n) => n.id === "export")?.words);
  await act(page, (m) => m.words.setText(1, ""));
  await closedPress();
  await step(page, "empty-caption");
  assert.equal(await strip(), "มีซับที่ยังว่างอยู่");
  await act(page, (m) => m.words.setText(1, "มีคำแล้ว"));
  await saved(page);
  assert.equal(await strip(), undefined);
  await page.setOfflineMode(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await closedPress();
  await step(page, "failed");
  assert.equal(await act(page, (m) => m.notices[0]?.id), "export");
  assert.match((await strip())!, /ไม่มีเน็ต/);
  await page.setOfflineMode(false);
  await until(page, () => !window.clip.offline);
  await step(page, "ask");
  assert.equal(await strip(), undefined);
  await close();
});

check("expired sign-in gives the way back", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true, answer: (r) =>
    jobs([r]).length ? { status: 401, body: { error: "Unauthorized" } } : clip.answer(r) });
  await start(page);
  await step(page, "failed");
  assert.match(await words(page), /เข้าสู่ระบบอีกครั้ง/);
  assert.ok(await page.$('.te-file a[href="/login"]'));
  await close();
});

check("ready keeps focus, prevents undo behind the box and offers the TikTok choice again", async () => {
  const clip = await studio.clip(MUSIC);
  const { page, requests, close } = await screen(clip, [1440, 900]);
  await act(page, (m) => m.words.setText(1, "คำก่อนส่งออก"));
  await until(page, () => window.model.save.state === "saved");
  await page.click(".te-go");
  await land(page);
  await page.focus(main);
  await page.keyboard.press("Enter");
  await step(page, "ready");
  await land(page);
  assert.ok(await page.$(".te-file :focus"));
  await page.keyboard.down("Control");
  await page.keyboard.press("z");
  await page.keyboard.up("Control");
  await land(page);
  assert.equal((await texts(page))[1], "คำก่อนส่งออก");
  await pressWords(page, "เปลี่ยนตัวเลือกส่งออก");
  await step(page, "ask");
  await page.click(file + " " + toggle);
  await page.click(main);
  await step(page, "ready");
  assert.equal((jobs(requests).at(-1)!.body as { subtitleOverlayConfig: { dualTikTokExport: boolean } }).subtitleOverlayConfig.dualTikTokExport, true);
  await close();
});

check("duration_exceeded keeps the Thai sentence and the link to plans", async () => {
  const clip = await studio.clip(CLIP);
  clip.rest();
  const { page, close } = await visit(clip);
  await start(page);
  await until(page, () => window.clip.latestFile?.state === "making");
  const [job] = await clip.jobs("export");
  const errorMessage = "คลิปยาวเกินที่แพ็กเกจนี้ทำได้";
  await studio.prisma.videoJob.update({ where: { id: job.id }, data: { status: "failed", errorCode: "duration_exceeded", errorMessage } });
  await step(page, "failed");
  assert.ok((await words(page)).includes(errorMessage));
  assert.match(await words(page), /ดูแพ็กเกจ/);
  await close();
});

const pressWords = (page: Page, label: string) => page.evaluate((wanted) => {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>(".te-file button")).find((el) => el.innerText === wanted);
  if (!button) throw new Error("no button " + wanted);
  button.click();
}, label);

check("music, both downloads, schedule, expiring allowance, one dismissible first-clip offer and gallery", async () => {
  const clip = await studio.clip(MUSIC);
  const first = "/api/convert/first-clip";
  const { page, requests, close } = await visit(clip, { answer: async (request) => {
    if (request.path === first) return { body: { show: true, founding: null, benefits: { minutesPerMonth: 80 }, monthlyPriceThb: 250 } };
    const result = await clip.answer(request);
    if (request.path === "/api/user/me") return { body: { ...result!.body as object,
      expiringGrant: { plan: "PRO", daysLeft: 2, expiresAt: new Date(Date.now() + 172800000).toISOString() } } };
    return result;
  } });
  const offers = () => requests.filter(({ path }) => path === first).map(({ method }) => method);
  await observe(page);
  await open(page);
  await page.click(file + " " + toggle);
  await land(page);
  clip.rest();
  await page.click(main);
  await until(page, () => window.clip.latestFile?.state === "making");
  assert.deepEqual(offers(), []);
  assert.equal((jobs(requests)[0].body as { subtitleOverlayConfig: { dualTikTokExport: boolean } }).subtitleOverlayConfig.dualTikTokExport, true);
  // The throwaway renderer gives a single film. Supply its optional sibling before the real poll returns.
  await clip.goAnd(async () => {
    const [job] = await clip.jobs("export");
    const output = JSON.parse(job.outputJson!);
    output.tiktokSoundVideoUrl = "/api/renders/voice-only.mp4";
    await studio.prisma.videoJob.update({ where: { id: job.id }, data: { outputJson: JSON.stringify(output) } });
  });
  await step(page, "ready");
  await page.waitForSelector(".te-file .of-x");
  assert.match(await words(page), /หมดในอีก 2 วัน/);
  assert.match(await words(page), /ทำคลิปใหม่/);
  assert.match(await words(page), /ทำตอนต่อไป/);
  await measure(page, "ready", "with-offer");
  assert.equal((await downloads(page)).length, 1);
  await pressWords(page, "ดาวน์โหลดอีกครั้ง");
  await pressWords(page, "ไฟล์สำหรับใส่เสียงใน TikTok");
  const [one, two, three] = await downloads(page);
  assert.deepEqual(one, two);
  assert.deepEqual(three, ["/api/renders/voice-only.mp4", one[1].replace(".mp4", "-forTikTokSound.mp4")]);
  await pressWords(page, "ตั้งเวลาโพสต์");
  const url = new URL(await page.evaluate(() => sessionStorage.getItem("schedule")!));
  assert.ok(url.searchParams.get("videoUrl")?.endsWith(one[0]));
  assert.equal(url.searchParams.get("title"), await act(page, (m) => m.name));
  assert.equal(url.searchParams.get("durationSec"), "18");
  assert.ok(await page.evaluate(() => !!sessionStorage.getItem("pack")));
  assert.equal(await act(page, (m) => m.said?.words), "คัดลอกแคปชันแล้ว");
  await page.keyboard.press("Escape");
  await open(page);
  assert.deepEqual(offers(), ["GET"]);
  await page.click(".te-file .of-x");
  await until(page, () => !document.querySelector(".of-x"));
  assert.ok(await page.$(".te-file :focus"));
  await pressWords(page, "ดูในคลิปของฉัน");
  await until(page, () => window.gone.includes("/videos"));
  assert.deepEqual(offers(), ["GET", "POST"]);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("hero-first-clip-convert-armed")), null);
  await charged(clip);
  await close();
});

check("follow-up saves and creates just one continuation, then loads it with its notice", async () => {
  const clip = await studio.clip(CLIP);
  const next = await studio.clip(CLIP);
  const path = `/api/editor-projects/${clip.id}/follow-up`;
  const { page, requests, close } = await visit(clip, { answer: (request) => request.path === path
    ? { body: { projectId: next.id, fallbacks: ["เปลี่ยนเสียงให้แล้ว"] } }
    : request.path.includes(next.id) || request.path.includes(next.root.id) ? next.answer(request) : clip.answer(request) });
  await observe(page);
  await start(page);
  await step(page, "ready");
  await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>(".te-file button")).find((el) => el.innerText === "ทำตอนต่อไป")!;
    button.click();
    button.click();
  });
  await until(page, (id) => new URL(location.href).searchParams.get("projectId") === id, next.id);
  assert.equal(new URL(page.url()).searchParams.get("followUpFallback"), "เปลี่ยนเสียงให้แล้ว");
  assert.deepEqual(requests.filter((r) => r.path === path).map((r) => r.method), ["POST"]);
  await close();
});

check("an edit during a recovered picture job stops the file and keeps the note", async () => {
  const clip = await studio.clip(CLIP);
  const { page, again, close } = await visit(clip);
  await act(page, (m) => m.picture.transitionDefault.set("cut"));
  await saved(page);
  clip.rest();
  await start(page);
  await until(page, () => Object.values(localStorage).some((v) => v.includes('"thenMakeFile":true')));
  await again();
  await until(page, () => window.clip.puttingPicturesIn && window.clip.thenMakeFile);
  await act(page, (m) => m.words.setText(1, "แก้ระหว่างรอ"));
  clip.go();
  await step(page, "ask");
  await open(page);
  await act(page, (m) => m.words.setText(2, "แก้อีกครั้ง"));
  assert.match(await words(page), /มีการแก้คลิป เริ่มส่งออกใหม่ได้เลย/);
  assert.equal((await clip.jobs("export")).length, 0);
  await charged(clip);
  await close();
});

check("new clip resets the project and loads a different address", async () => {
  const clip = await studio.clip(CLIP);
  const next = await studio.clip({ ...CLIP, as: "none" });
  const { page, requests, close } = await visit(clip, { answer: (request) => {
    if (request.method === "POST" && request.path === "/api/editor-projects") {
      return next.answer({ ...request, method: "GET", path: "/api/editor-projects/" + next.id });
    }
    return request.path.includes(next.id) ? next.answer(request) : clip.answer(request);
  } });
  await observe(page);
  await start(page);
  await step(page, "ready");
  await pressWords(page, "ทำคลิปใหม่");
  await until(page, (id) => new URL(location.href).searchParams.get("projectId") === id, next.id);
  assert.equal(requests.filter((r) => r.method === "POST" && r.path === "/api/editor-projects").length, 1);
  await close();
});

await harness.finish();
