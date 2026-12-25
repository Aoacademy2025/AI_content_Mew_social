/**
 * The slip about a file and the yellow offer strip in a real browser (redesign step 4). The slip in the real menu of
 * the studio: which files it tells about, its words, where it leads, and that nothing is asked unless something runs.
 * The strip on the real finished-clip page with the real button of a file, fed with what the real rule of the offer
 * decides for each kind of person.
 *
 * CLIP_SHOTS=<dir> says where the pictures go, CLIP_ONLY=<words> which checks run.
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { decideFirstClipConvertPrompt, type FirstClipConvertDecision } from "../src/lib/first-clip-convert";
import { CLIP_SIZES, contrast, everySize, focusOrder, land, openHarness, PATIENCE_MS, shoot, type Answerer, type OpenClip, type Request } from "./clip-browser-harness.mts";
import { CLERK_ID } from "./studio-browser-harness.mts";

const harness = await openHarness({
  frame: true,
  // The faces of the subtitles are Google's and are fetched by the browser: no net in this check.
  stubs: { "@/components/subtitle-fonts": "export const SubtitleFonts = () => null;" },
  view: `
    import { ClipPage } from "./src/components/clip/clip-page";
    import { ClipFileStatus as FileStatus } from "./src/components/clip/clip-file-status";
    import { OfferStrip } from "./src/components/clip/offer-strip";
    import { ClipName as Name } from "./src/components/clip/clip-name";
    import { ClipPlayer as Player } from "./src/components/clip/clip-player";
    import { EditPage } from "./src/components/clip/edit-page";

    const parts = { FileStatus, OfferStrip };
    // The real edit page with the real strip and the real file part. Its other parts are not what is looked at here.
    const None = () => null;
    const tool = { now: () => "แบบของคลิปนี้", Panel: None };
    const editParts = { Player, Name, FileStatus, OfferStrip, PicturePicker: None, subtitle: tool, headline: tool, logo: tool, music: tool,
      TimingStrip: None, AiChanges: None, AiTag: None, agentRows: () => new Set() };
    const View = ({ session, file, history, phone, props }) => props.only === "page" ? <div data-clip-page="other" />
      : props.only === "editPage" ? <EditPage session={session} file={file} history={history} surface={phone ? "edit_mobile" : "edit_desktop"} startMs={null} parts={editParts} />
      : props.only === "strip" ? <div data-clip-page="edit" className={"pk " + clipFace.variable + " " + clipFonts} style={{ minHeight: "100vh", background: "var(--pk-red)" }}>
          <div style={{ padding: "90px 16px", maxWidth: props.width }}><OfferStrip page="edit" /></div>
        </div>
      : <ClipPage session={session} file={file} surface={phone ? "finished_mobile" : "finished_desktop"} parts={parts} />;
  `,
});
const { open, check, finish } = harness;

/** The words the plan and the design name, without spaces: a line can be cut anywhere. */
const tight = (text: string) => text.replace(/\s+/g, "");
const settled = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));
const events = (page: Page) => page.evaluate(() => (window as unknown as { __events?: [string, Record<string, unknown>][] }).__events ?? []);
const go = async (page: Page, href: string) => {
  await page.evaluate((to) => (window as unknown as { __go: (to: string) => void }).__go(to), href);
  await settled(page);
};
/** The answer to the next question about the clips, taken in by the page. */
const answered = async (page: Page, does: () => Promise<unknown>) => {
  const coming = page.waitForResponse((response) => response.url().endsWith("/api/videos/jobs/active"), { timeout: PATIENCE_MS });
  await does();
  await coming;
  await settled(page);
};

// ── The slip ───────────────────────────────────────────────────────────────

type File = { jobId: string; projectId: string; title: string; state: "making" | "ready" | "failed"; at: string };
type Clip = { jobId: string; projectId: string | null; title: string; at: string };
type World = { making: Clip[]; ready: Clip[]; failed: Clip[]; files: File[] };

const world = (more: Partial<World> = {}): World => ({ making: [], ready: [], failed: [], files: [], ...more });
const file = (n: number, state: File["state"] = "ready", at = n): File =>
  ({ jobId: `export-${n}`, projectId: `project-${n}`, title: `คลิปที่ ${n}`, state, at: new Date(Date.UTC(2026, 11, 25, 3, at)).toISOString() });
const clipOf = (n: number, at = n): Clip => ({ jobId: `job-${n}`, projectId: `project-${n}`, title: `คลิปที่ ${n}`, at: new Date(Date.UTC(2026, 11, 25, 3, at)).toISOString() });

/** What this browser remembers that it asked for, written as `asked-files.ts` writes it. */
const remember = (page: Page, files: File[], state: "asked" | "handed" = "asked") => page.evaluate(
  ([key, kept]) => localStorage.setItem(key, JSON.stringify(kept)),
  [`studio-asked-files:${CLERK_ID}`, files.map(({ jobId, projectId }) => ({ jobId, projectId, state, at: Date.now() }))] as const);

/** The page of the studio with these files asked for by this browser, after a fresh load. */
async function studio(now: World, asked: File[], options: { size?: readonly [number, number]; netErrors?: boolean } = {}) {
  const opened = await open("ready", {
    props: { only: "page" },
    size: options.size,
    netErrors: options.netErrors,
    answer: (request) => request.path === "/api/videos/jobs/active" ? { body: now } : request.method === "PATCH" ? { body: {} } : null,
  });
  await remember(opened.page, asked);
  await answered(opened.page, async () => { await opened.page.reload({ waitUntil: "load" }); });
  await land(opened.page);
  return opened;
}
const slipOf = (page: Page) => page.evaluate(() => {
  const node = document.querySelector<HTMLElement>(".pk-slip");
  return node && {
    kind: node.dataset.kind, says: node.querySelector("b")!.textContent, name: node.querySelector("p span")?.textContent ?? null,
    button: node.querySelector("a")!.textContent, href: node.querySelector("a")!.getAttribute("href"),
  };
});
const slip = (page: Page) => page.waitForSelector(".pk-slip", { timeout: PATIENCE_MS });
const asks = (opened: OpenClip) => opened.requests.filter(({ path }) => path === "/api/videos/jobs/active").length;

check("slip, a file is ready: its words, read aloud, leads to the clip and does not come back", async () => {
  const opened = await studio(world({ files: [file(1)] }), [file(1)]);
  const { page } = opened;
  await slip(page);
  assert.deepEqual(await slipOf(page), { kind: "file_ready", says: "ไฟล์พร้อมแล้ว", name: "คลิปที่ 1", button: "ดาวน์โหลด", href: "/clip/project-1" });
  await page.waitForFunction(() => [...document.querySelectorAll('[role="status"]')].some((node) => node.textContent === "ไฟล์พร้อมแล้ว คลิปที่ 1"), { timeout: PATIENCE_MS });
  assert.equal(await page.title(), "", "a file says nothing in the title of the tab");
  assert.equal(await page.$(".pk-rec"), null, "no lamp for a file");
  await page.click(".pk-slip a");
  await page.waitForFunction(() => !document.querySelector(".pk-slip"), { timeout: PATIENCE_MS });
  assert.equal(await page.evaluate(() => location.pathname), "/clip/project-1");
  assert.deepEqual((await events(page)).filter(([name]) => name === "clip_slip_pressed"), [["clip_slip_pressed", { kind: "file_ready" }]]);
  await go(page, "/styles");
  assert.equal(await slipOf(page), null, "not again on the next page");
  await answered(page, async () => { await page.reload({ waitUntil: "load" }); });
  assert.equal(await slipOf(page), null, "nor at the next visit");
  await opened.close();
});

check("slip, a file failed: its words, and the close button ends it", async () => {
  const opened = await studio(world({ files: [file(2, "failed")] }), [file(2)]);
  const { page } = opened;
  await slip(page);
  assert.deepEqual(await slipOf(page), { kind: "file_failed", says: "ทำไฟล์ไม่ได้", name: "คลิปที่ 2", button: "ลองอีกครั้ง", href: "/clip/project-2" });
  await page.click(".pk-slip-x");
  await page.waitForFunction(() => !document.querySelector(".pk-slip"), { timeout: PATIENCE_MS });
  await answered(page, async () => { await page.reload({ waitUntil: "load" }); });
  assert.equal(await slipOf(page), null);
  await opened.close();
});

check("slip, only for a file this browser asked for and did not hand over", async () => {
  const elsewhere = await studio(world({ files: [file(1)] }), []);
  assert.equal(await slipOf(elsewhere.page), null, "asked for on another device");
  await elsewhere.close();
  const handed = await studio(world({ files: [file(1)] }), []);
  await remember(handed.page, [file(1)], "handed");
  await answered(handed.page, async () => { await handed.page.reload({ waitUntil: "load" }); });
  assert.equal(await slipOf(handed.page), null, "handed over");
  await handed.close();
  // Another tab hands it over while the slip hangs here.
  const open2 = await studio(world({ files: [file(1)] }), [file(1)]);
  await slip(open2.page);
  await remember(open2.page, [file(1)], "handed");
  await open2.page.evaluate(() => window.dispatchEvent(new Event("storage")));
  await open2.page.waitForFunction(() => !document.querySelector(".pk-slip"), { timeout: PATIENCE_MS });
  await open2.close();
});

check("slip, what one account asked for is not told to the next one", async () => {
  const opened = await studio(world({ files: [file(1)] }), [file(1)]);
  const { page } = opened;
  await slip(page);
  await answered(page, () => page.evaluate(() => (window as unknown as { __signIn: (id: string) => void }).__signIn("clerk-2")));
  await page.waitForFunction(() => !document.querySelector(".pk-slip"), { timeout: PATIENCE_MS });
  await opened.close();
});

check("slip, not on the pages of that clip itself", async () => {
  const opened = await studio(world({ files: [file(1)] }), [file(1)]);
  const { page } = opened;
  await slip(page);
  for (const href of ["/clip/project-1", "/clip/project-1/edit"]) {
    await go(page, href);
    await page.waitForFunction(() => !document.querySelector(".pk-slip"), { timeout: PATIENCE_MS });
  }
  for (const href of ["/clip/project-10", "/styles"]) {
    await go(page, href);
    await slip(page);
  }
  await opened.close();
});

check("slip, a finished clip goes before a file and leads to the clip's page", async () => {
  const opened = await studio(world({ ready: [clipOf(1, 1)], files: [file(2, "ready", 30)] }), [file(2)]);
  const { page } = opened;
  await slip(page);
  assert.deepEqual(await slipOf(page), { kind: "ready", says: "คลิปเสร็จแล้ว", name: "คลิปที่ 1", button: "ดูคลิป", href: "/clip/project-1" });
  // Closed: the file comes after it.
  await page.click(".pk-slip-x");
  await page.waitForFunction(() => document.querySelector(".pk-slip b")?.textContent === "ไฟล์พร้อมแล้ว", { timeout: PATIENCE_MS });
  await opened.close();
});

check("slip, new pictures made the clip once more and its file was asked for here: no word about the clip", async () => {
  // The browser keeps a file for a day: these times are of the last hour.
  const minute = (n: number) => Date.now() - 3_600_000 + n * 60_000;
  const late = { ...clipOf(1), at: new Date(minute(5)).toISOString() };
  const inBrowser = (at: number, state: "asked" | "handed" = "handed") => ({ jobId: "export-1", projectId: "project-1", state, at: minute(at) });
  const onServer = (at: number): File => ({ ...file(1), at: new Date(minute(at)).toISOString() });
  const cases = [
    ["handed over after it", late, inBrowser(6), [], null],
    ["the clock of this browser is behind", late, inBrowser(1), [onServer(6)], null],
    ["asked for, and ready now", late, inBrowser(6, "asked"), [onServer(7)], "ไฟล์พร้อมแล้ว"],
    ["an agent made it again after the file", late, inBrowser(4), [onServer(4)], "คลิปเสร็จแล้ว"],
    ["another clip", { ...late, projectId: "project-2" }, inBrowser(6), [], "คลิปเสร็จแล้ว"],
  ] as const;
  await Promise.all(cases.map(async ([name, ready, kept, files, says]) => {
    const opened = await studio(world({ ready: [ready], files: [...files] }), []);
    const { page } = opened;
    await page.evaluate(([key, one]) => localStorage.setItem(key, JSON.stringify([one])), [`studio-asked-files:${CLERK_ID}`, kept] as const);
    await answered(page, async () => { await page.reload({ waitUntil: "load" }); });
    await land(page);
    assert.equal((await slipOf(page))?.says ?? null, says, name);
    await opened.close();
  }));
});

check("slip, a file and a failed clip: the newer news", async () => {
  for (const [files, failed, says] of [
    [file(2, "ready", 30), clipOf(1, 1), "ไฟล์พร้อมแล้ว"],
    [file(2, "ready", 1), clipOf(1, 30), "คลิปทำไม่สำเร็จ"],
  ] as const) {
    const opened = await studio(world({ failed: [failed], files: [files] }), [files]);
    await slip(opened.page);
    assert.equal((await slipOf(opened.page))!.says, says);
    await opened.close();
  }
});

check("slip, a file is being made: asked again until it is there, and nothing for one that nobody here waits for", async () => {
  // Opened first: its next question, if it had one, would come before the one that is waited for below.
  const quiet = await studio(world({ files: [file(3, "making")] }), []);
  const quietBefore = asks(quiet);
  const now = world({ files: [file(1, "making")] });
  const opened = await studio(now, [file(1)]);
  const { page } = opened;
  assert.equal(await slipOf(page), null, "no slip before it is there");
  assert.equal(await page.$(".pk-rec"), null, "no lamp for a file");
  const before = asks(opened);
  now.files = [file(1)];
  await slip(page);
  assert.equal((await slipOf(page))!.says, "ไฟล์พร้อมแล้ว");
  assert.equal(asks(opened), before + 1, "one more question was enough");
  assert.equal(asks(quiet), quietBefore, "a file made elsewhere is not watched");
  await opened.close();
  await quiet.close();
});

check("slip, an answer without files is read as before", async () => {
  const old = { making: [], ready: [], failed: [clipOf(1)] } as unknown as World;
  const opened = await studio(old, [file(1)]);
  await slip(opened.page);
  assert.equal((await slipOf(opened.page))!.says, "คลิปทำไม่สำเร็จ");
  await opened.close();
});

check("slip, it fits in every size", async () => {
  for (const size of CLIP_SIZES) {
    for (const [name, one] of [["ready", file(1)], ["failed", file(1, "failed")]] as const) {
      const opened = await studio(world({ files: [{ ...one, title: "กาแฟคั่วใหม่ของร้านเรา หอมตั้งแต่ซองยังไม่เปิด ลองแล้วจะรู้" }] }), [one], { size });
      const { page } = opened;
      await slip(page);
      await land(page);
      const seen = await page.evaluate(() => {
        const node = document.querySelector(".pk-slip")!;
        const box = node.getBoundingClientRect();
        return {
          left: box.left, right: box.right, width: document.documentElement.clientWidth, page: document.documentElement.scrollWidth,
          targets: [...node.querySelectorAll("a, button")].map((target) => target.getBoundingClientRect()).map(({ width, height }) => [width, height]),
          said: (() => {
            const range = document.createRange();
            range.selectNodeContents(node.querySelector("b")!);
            return new Set([...range.getClientRects()].map((line) => Math.round(line.top / 6))).size;
          })(),
        };
      });
      const at = `${name} ${size.join("x")}`;
      assert.ok(seen.left >= 2.5 && seen.right <= seen.width - 2.5 && seen.page <= seen.width, `${at}: inside the window (${JSON.stringify(seen)})`);
      assert.ok(seen.targets.every(([width, height]) => width >= 43.5 && height >= 43.5), `${at}: ${JSON.stringify(seen.targets)}`);
      assert.equal(seen.said, 1, `${at}: the words stand in one line`);
      await shoot(page, `slip-${name}`);
      await opened.close();
    }
  }
});

// ── The offer strip ────────────────────────────────────────────────────────

const BENEFITS = { storageDays: 7, minutesPerMonth: 80, monthlyCredits: 100 };
const FOUNDING = { active: true, remaining: 12, total: 100, percentOff: 50 };
type Person = Partial<Parameters<typeof decideFirstClipConvertPrompt>[0]>;
const decide = (person: Person): FirstClipConvertDecision => decideFirstClipConvertPrompt({
  isInternal: false, isRecurringPayer: false, hasCompletedVideo: true, monthlyPriceThb: 500, benefits: BENEFITS, founding: FOUNDING, ...person,
});
const PEOPLE = {
  "a trial with seats left": {},
  "a trial without seats": { founding: { ...FOUNDING, remaining: 0 } },
  "a trial after the founding offer": { founding: null },
} satisfies Record<string, Person>;
const NOBODY = {
  "an internal account": { isInternal: true },
  "a payer by card": { isRecurringPayer: true },
  "a payer for a term": { isPaidEquivalent: true },
  "a person who said not now 10 days ago": { dismissedAt: new Date(Date.now() - 10 * 86_400_000) },
} satisfies Record<string, Person>;

/** The server's own side of the offer: it remembers "not now" and decides again with it. */
function offerServer(person: Person, answer?: Awaited<ReturnType<Answerer>>) {
  const posts: unknown[] = [];
  let dismissedAt: Date | null = null;
  const serve: Answerer = (request: Request) => {
    if (request.path !== "/api/convert/first-clip") return null;
    if (request.method === "POST") {
      posts.push(request.body);
      dismissedAt = new Date();
      return { body: { ok: true } };
    }
    return answer ?? { body: decide({ ...person, ...(dismissedAt ? { dismissedAt } : {}) }) };
  };
  return { serve, posts };
}

const HANDED = { state: "started", handedOver: true } as const;
const asked = (opened: OpenClip, method = "GET") => opened.requests.filter((request) => request.path === "/api/convert/first-clip" && request.method === method).length;
/** The events that would arm the pop-up of the old pages. */
const listenForArming = (page: Page) => page.evaluate(() => {
  const armed: string[] = [];
  (window as unknown as { __armed: string[] }).__armed = armed;
  for (const name of ["hero-first-clip-completed", "hero-first-clip-viewed", "hero-first-clip-exported-view"]) window.addEventListener(name, () => armed.push(name));
});
const armed = (page: Page) => page.evaluate(() => [...(window as unknown as { __armed: string[] }).__armed, sessionStorage.getItem("hero-first-clip-convert-armed")]);
/** `words` are those in plain letters: the poster lettering of the founding offer is told by `name` alone. */
const strip = (page: Page) => page.evaluate(() => {
  const node = document.querySelector<HTMLElement>(".of");
  const name = node && document.getElementById(node.getAttribute("aria-labelledby")!)!;
  return node && name && {
    kind: node.dataset.offer, words: window.__look.texts().filter(({ parent }) => node.contains(parent)).map(({ content }) => content).join(" "),
    name: name.getAttribute("aria-label") ?? name.textContent, lettered: node.querySelector(".pk-tt .f")?.textContent?.replace(/O/g, "0") ?? null,
    link: [node.querySelector("a")!.textContent, node.querySelector("a")!.getAttribute("href")],
    close: node.querySelector("button")!.getAttribute("aria-label"),
  };
});
const rowsShown = (page: Page) => page.evaluate(() => window.__look.within(".cl-rows > div").length);
const offerIn = (page: Page) => page.waitForSelector(".of", { timeout: PATIENCE_MS });

check("strip, founding seats: its words, the way to the packages, and no pop-up is armed", async () => {
  const server = offerServer(PEOPLE["a trial with seats left"]);
  const opened = await open("ready", { file: HANDED, answer: server.serve });
  const { page } = opened;
  await listenForArming(page);
  await offerIn(page);
  await land(page);
  const seen = (await strip(page))!;
  assert.deepEqual([seen.kind, seen.link, seen.close], ["founding", ["ดูแพ็กเกจ", "/pricing"], "ปิดข้อเสนอนี้"]);
  assert.equal(tight(seen.words), tight("รายปีลด 50% เหลือ 12 จาก 100 ที่นั่ง ดูแพ็กเกจ"));
  assert.deepEqual([seen.name, tight(seen.lettered!)], ["ราคาผู้ก่อตั้ง", "ราคาผู้ก่อตั้ง"]);
  assert.equal(await rowsShown(page), 0, "the strip stands where the words of the clip are");
  assert.deepEqual((await events(page)).filter(([name]) => name.startsWith("paywall")), [["paywall_shown", { surface: "clip_page_offer", page: "finished" }]]);
  await everySize(page, "offer-founding", { main: true, skip: ".cl-layers" });
  // On a phone it is under the first screen: a picture of it there, and with what stands round it on a computer.
  for (const size of [CLIP_SIZES[2], CLIP_SIZES[3]]) {
    await page.setViewport({ width: size[0], height: size[1] });
    await land(page);
    await page.$eval(".of", (node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await shoot(page, "offer-founding-wound");
    await page.evaluate(() => document.querySelectorAll("*").forEach((node) => { node.scrollTop = 0; }));
  }
  assert.deepEqual(await armed(page), [null]);
  assert.equal(asked(opened), 1, "asked once");
  await opened.close();
});

for (const [who, person] of Object.entries(PEOPLE).slice(1)) {
  check(`strip, ${who}: the usual words with the real price and minutes`, async () => {
    const server = offerServer(person);
    const opened = await open("ready", { file: HANDED, answer: server.serve });
    const { page } = opened;
    await offerIn(page);
    await land(page);
    const seen = (await strip(page))!;
    assert.equal(seen.kind, "usual");
    assert.equal(tight(seen.words), tight("ทำแบบนี้ได้อีก 80 นาทีทุกเดือน PRO เดือนละ 500 บาท ดูแพ็กเกจ"));
    assert.equal(tight(seen.name!), tight("ทำแบบนี้ได้อีก 80 นาทีทุกเดือน"));
    if (who === "a trial without seats") await everySize(page, "offer-usual", { main: true, skip: ".cl-layers" });
    await opened.close();
  });
}

for (const [who, person] of Object.entries(NOBODY)) {
  check(`strip, ${who}: nothing is shown and the words of the clip stay`, async () => {
    const server = offerServer(person);
    const opened = await open("ready", { file: HANDED, answer: server.serve });
    const { page } = opened;
    await page.waitForFunction(() => performance.getEntriesByType("resource").some((entry) => entry.name.endsWith("/api/convert/first-clip")), { timeout: PATIENCE_MS });
    await settled(page);
    assert.equal(await strip(page), null);
    assert.equal(await page.$(".of-box"), null);
    assert.ok(await rowsShown(page) > 0);
    assert.deepEqual((await events(page)).filter(([name]) => name.startsWith("paywall")), []);
    await opened.close();
  });
}

for (const [what, answer] of [["cut", "cut"], ["500", { status: 500, body: { error: "fixture" } }], ["never", "never"]] as const) {
  check(`strip, no answer from the server (${what}): nothing is shown and nothing breaks`, async () => {
    const server = offerServer({}, answer);
    const opened = await open("ready", { file: HANDED, answer: server.serve, netErrors: true });
    const { page } = opened;
    const sent = () => asked(opened) > 0;
    await page.waitForFunction(() => window.__look.roots().length > 0);
    for (let turn = 0; !sent() && turn < 600; turn += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(sent(), "it was asked");
    await settled(page);
    assert.equal(await strip(page), null);
    assert.ok(await rowsShown(page) > 0);
    await opened.close();
  });
}

check("strip, not before a file was handed over: the server is not even asked", async () => {
  const server = offerServer({});
  for (const state of ["ready", "making", "failed"] as const) {
    const opened = await open("ready", { file: { state, handedOver: false }, answer: server.serve });
    await settled(opened.page);
    assert.equal(await strip(opened.page), null);
    assert.equal(asked(opened), 0, state);
    await opened.close();
  }
});

check("strip, closed: told to the server, counted, gone for the next page load, and the focus goes to the main button", async () => {
  const server = offerServer({});
  const opened = await open("ready", { file: HANDED, answer: server.serve });
  const { page } = opened;
  await listenForArming(page);
  await offerIn(page);
  await land(page);
  await page.focus(".of button");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector(".of"), { timeout: PATIENCE_MS });
  await settled(page);
  assert.ok(await rowsShown(page) > 0, "the words of the clip are back");
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("pk-go")), true);
  await page.waitForFunction(() => performance.getEntriesByType("resource").filter((entry) => entry.name.endsWith("/api/convert/first-clip")).length >= 2, { timeout: PATIENCE_MS });
  assert.deepEqual(server.posts, [{ action: "dismiss" }]);
  assert.deepEqual((await events(page)).filter(([name]) => name.startsWith("paywall")).map(([name, more]) => [name, more.surface]), [
    ["paywall_shown", "clip_page_offer"], ["paywall_dismissed", "clip_page_offer"],
  ]);
  assert.deepEqual(await armed(page), [null]);
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => performance.getEntriesByType("resource").some((entry) => entry.name.endsWith("/api/convert/first-clip")), { timeout: PATIENCE_MS });
  await settled(page);
  assert.equal(await strip(page), null, "the server says: not now");
  await opened.close();
});

check("strip, on the edit page: the same offer in a narrow and in a wide place, named for that page", async () => {
  const server = offerServer({});
  for (const [width, size] of [[360, [390, 844]], [556, [1366, 768]], [1100, [1440, 900]]] as const) {
    const opened = await open("ready", { props: { only: "strip", width }, size, answer: server.serve });
    const { page } = opened;
    await offerIn(page);
    await land(page);
    await shoot(page, `offer-edit-${width}`);
    const boxes = await page.evaluate(() => {
      const node = document.querySelector(".of")!;
      const own = node.getBoundingClientRect();
      return {
        // The slanted lettering may reach a little over the edge of the paper, as in the design.
        outside: [...node.querySelectorAll(".of-name, .of-words, a, button")].flatMap((part) => {
          const box = part.getBoundingClientRect();
          return box.left >= own.left - 1 && box.right <= own.right + 1 && box.top >= own.top - 4 && box.bottom <= own.bottom + 4 ? []
            : [`${part.className} ${[box.left - own.left, box.top - own.top, own.right - box.right, own.bottom - box.bottom].map(Math.round).join(" ")}`];
        }),
        targets: [...node.querySelectorAll("a, button")].map((part) => part.getBoundingClientRect()).every((box) => box.width >= 43.5 && box.height >= 43.5),
        covered: [...node.querySelectorAll<HTMLElement>("a, button")].filter((part) => window.__look.over(part)).length,
      };
    });
    assert.deepEqual(boxes, { outside: [], targets: true, covered: 0 }, `${width} wide`);
    // The edit page has the strip in a box that cuts: the figure and the shadow of the paper stay inside its own box.
    const cut = await page.evaluate(() => {
      const own = document.querySelector(".of-box")!.getBoundingClientRect();
      const paper = document.querySelector(".of")!.getBoundingClientRect();
      const drawn = [...document.querySelectorAll(".of-boy svg path")].map((part) => part.getBoundingClientRect()).filter((box) => box.width);
      return Object.entries({
        "the figure, above": own.top - Math.min(...drawn.map((box) => box.top)),
        "the figure, below": Math.max(...drawn.map((box) => box.bottom)) - own.bottom,
        "the figure, left": own.left - Math.min(...drawn.map((box) => box.left)),
        // The thin bar of a narrow place has no shadow.
        ...(getComputedStyle(document.querySelector(".of")!, "::after").display === "none" ? {} : {
          "the shadow, below": paper.bottom + 8 - own.bottom,
          "the shadow, left": own.left - (paper.left - 6),
        }),
      }).filter(([, over]) => over > 1).map(([what, over]) => `${what}: ${Math.round(over)}px`);
    });
    assert.deepEqual(cut, [], `${width} wide`);
    assert.deepEqual((await events(page)).at(-1), ["paywall_shown", { surface: "clip_page_offer", page: "edit" }]);
    await opened.close();
  }
});

/** All of the edit page but the lines and their notes, for the measures that are about the strip. */
const AROUND = ".ed-bk, .ed-hd, .ed-sheet, .ed-more, .ed-win, .ed-clp, .ed-track, .ed-ctl, .ed-side, .cl-layers";
/** The edit page of a phone after a download, with the strip at the head of the list. */
async function editOnPhone(person: Person, size: readonly [number, number]) {
  const server = offerServer(person);
  const opened = await open("ready", { props: { only: "editPage" }, file: HANDED, size, answer: server.serve });
  // On a phone this page lies over the menu: its first screen is the whole window.
  await opened.page.evaluate(() => { window.__look.room = () => ({ top: 0, floor: window.innerHeight }); });
  await offerIn(opened.page);
  await land(opened.page);
  return opened;
}

for (const [who, person] of [["founding seats", PEOPLE["a trial with seats left"]], ["no founding seats", PEOPLE["a trial without seats"]]] as const) {
  check(`strip on the edit page of a phone, ${who}: a thin bar, and a whole line of the list stays in view`, async () => {
    for (const size of [[390, 664], [390, 844], [360, 640]] as const) {
      const opened = await editOnPhone(person, size);
      const { page } = opened;
      await shoot(page, `bar-${who === "founding seats" ? "founding" : "usual"}`);
      const at = size.join("x");
      const seen = await page.evaluate(() => {
        const list = document.querySelector(".ed-col")!.getBoundingClientRect();
        // "อีก n ประโยค" may not lie over the line either.
        const more = document.querySelector<HTMLElement>(".ed-more:not([hidden])")?.getBoundingClientRect().top;
        const floor = Math.min(list.bottom, document.querySelector(".ed-file")!.getBoundingClientRect().top, more ?? Infinity);
        const bar = document.querySelector(".of")!.getBoundingClientRect();
        const node = document.querySelector<HTMLElement>(".of")!;
        // The word "อีก n ประโยค" is not looked at: the edit page does not place it again when a note arrives late.
        return {
          barInView: bar.top >= list.top - 1 && bar.bottom <= floor,
          height: Math.round(bar.height),
          wholeLines: [...document.querySelectorAll(".ed-col [data-row]")].filter((line) => {
            const box = line.getBoundingClientRect();
            return !line.hasAttribute("data-cut") && box.top >= bar.bottom - 1 && box.bottom <= floor + 1;
          }).length,
          // Every word of the bar is inside it and not cut off by its own box.
          cut: [...node.querySelectorAll<HTMLElement>("h2, b, span, i, a, button")].filter((part) => {
            const box = part.getBoundingClientRect();
            if (box.width <= 1 || part.closest("svg, .pk-tt, .of-boy")) return false;
            return box.left < bar.left - 1 || box.right > bar.right + 1 || box.top < bar.top - 1 || box.bottom > bar.bottom + 1;
          }).map((part) => part.textContent),
          figure: [...node.querySelectorAll(".of-boy svg path")].map((part) => part.getBoundingClientRect()).filter((box) => box.width)
            .every((box) => box.left >= bar.left - 1 && box.right <= bar.right + 1 && box.top >= bar.top - 1 && box.bottom <= bar.bottom + 1),
          words: window.__look.texts().filter(({ parent }) => node.contains(parent)).map(({ content }) => content).join(" "),
        };
      });
      assert.ok(seen.barInView, `${at}: the bar is in view`);
      assert.ok(seen.wholeLines >= 1, `${at}: no whole line of the list is in view under the strip of ${seen.height}px`);
      assert.ok(seen.height <= 70, `${at}: the bar is ${seen.height}px high`);
      assert.deepEqual([seen.cut, seen.figure], [[], true], at);
      // Seats that do not fit are left out of the bar.
      assert.equal(tight(seen.words), tight(who === "founding seats" ? "ราคาผู้ก่อตั้ง รายปีลด 50% ดูแพ็กเกจ" : "ทำแบบนี้ได้อีก 80 นาทีทุกเดือน PRO เดือนละ 500 บาท ดูแพ็กเกจ"), at);
      assert.deepEqual(await contrast(page, AROUND), [], at);
      const { order, problems } = await focusOrder(page, AROUND);
      assert.deepEqual(problems, [], at);
      assert.ok(["ดูแพ็กเกจ", "ปิดข้อเสนอนี้"].every((name) => order.some((one) => one.startsWith(name))), `${at}: ${order.join(" | ")}`);
      await opened.close();
    }
  });
}

check("strip and slip stand still for a person who asked for that", async () => {
  const server = offerServer({});
  const still = await open("ready", { file: HANDED, answer: server.serve });
  await offerIn(still.page);
  await land(still.page);
  assert.deepEqual(await still.page.evaluate(() => [".of-boy .jump", ".of-boy .kk"].map((one) => getComputedStyle(document.querySelector(one)!).animationName)), ["none", "none"]);
  await still.close();
  const moving = await open("ready", { file: HANDED, answer: server.serve, moving: true });
  await offerIn(moving.page);
  assert.notEqual(await moving.page.evaluate(() => getComputedStyle(document.querySelector(".of-boy .jump")!).animationName), "none");
  await moving.close();
});

await finish();
