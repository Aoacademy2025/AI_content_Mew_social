/**
 * The detailed editor from the first press to the second file, as a person uses it: every part on its place, the real
 * session, routes, worker and a throwaway database, on a computer and on a phone. Then once more by keyboard alone, every
 * control pressed once, the presses the approved design was tried with, and the film over a slow line.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-flow.mts [1/3 | 2/3 | 3/3]
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import type { KeyInput, Page } from "puppeteer";
import { land, sidewaysScroll, type Answerer } from "./clip-browser-harness.mts";
import type { StudioClip } from "./clip-studio-server.ts";
import { COMPUTER, PHONE, hands, type Hands } from "./timeline-hands.mts";
import { CLIP, openTimelineStudio } from "./timeline-studio-harness.mts";

const all = await openTimelineStudio({ whole: true, charges: true });
const { studio, harness, until, ready, visit, saved, seen, steps, act } = all;
/** In the studio's own folder. */
const LOGO_FILE = join(process.cwd(), "public/logo.png");
const checks: [string, () => Promise<void>][] = [];
const check = (name: string, run: () => Promise<void>) => checks.push([name, run]);
/** A picture of the page beside the words when something is wrong. */
async function watched<Got>(page: Page, name: string, run: () => Promise<Got>): Promise<Got> {
  return run().catch(async (error: Error) => {
    if (process.env.CLIP_SHOTS) await page.screenshot({ path: `${process.env.CLIP_SHOTS}/flow-${name.replace(/\W+/g, "-")}.png` }).catch(() => {});
    throw error;
  });
}

const OWN = { ...CLIP, draft: { headlineHook: { enabled: true, headline: "แมวครองบ้าน", subheadline: "ทั้งวัน" }, backgroundMusic: { track: "/music/calm.mp3", volume: 0.2 } } };
const clock = (page: Page) => page.evaluate(() => Math.round(window.model.transport.clock.now()));
const inTheBox = (page: Page, words: string) => page.waitForFunction((wanted) => document.querySelector(".te-file")?.textContent?.replace(/\u2060/g, "").includes(wanted), { timeout: 20_000 }, words);
/** The timeline itself goes sideways, as it must. Nothing else may. */
const wide = (page: Page) => sidewaysScroll(page, ".tr-root");
const chosen = (page: Page) => page.evaluate(() => window.model.selection?.id ?? null);
const lastFile = (clip: StudioClip) => clip.burns().at(-1);

// ── 1. The whole way ───────────────────────────────────────────────────────

async function write(now: Hands, opener: string, computer: string, phone: string, words: string) {
  if (now.phone) { await now.tap(`[data-phone-opener="${opener}"]`); await now.type(phone, words); await now.keys(null, "Enter"); }
  else { await now.type(computer, words); if (opener === "write-caption") await now.keys(null, "Enter"); }
}
/** One of each kind. Each is one step back. */
const EDITS: [string, (now: Hands) => Promise<void>][] = [
  ["the words of a caption", async (now) => {
    await now.card("caption-1");
    await now.tool("subtitle");
    if (!now.phone && !await now.there(".te-rw-input")) await now.tap('.te-rw[data-caption-id="caption-1"]');
    await write(now, "write-caption", ".te-rw-input", '[aria-label="ข้อความซับ"]', "แมวตื่นสาย");
  }],
  ["a caption cut in two", async (now) => { await now.card("caption-3"); await now.seek(3_700); await now.command("caption-split"); }],
  ["a caption gone", async (now) => { await now.card("caption-9"); await now.command("caption-delete"); }],
  ["when a picture begins", async (now) => {
    await now.card("picture-2");
    await now.drag('.tr-edge[data-card-id="picture-2"][data-edge="start"]', -30, 0);
  }],
  ["another picture", async (now) => { await now.card("picture-1"); await now.tool("picture"); await now.tap('[aria-label="stock coffee-comic"]'); await until(now.page, () => window.model.picture.windows[1]?.edit?.src != null); await land(now.page); }],
  ["how a picture ends", async (now) => { await now.card("picture-3"); await now.tool("picture", true); await now.tap("ตัดทันที"); }],
  ["the look of the captions", async (now) => { await now.tool("subtitle"); await now.control("sub-tab-1"); await now.control("sub-size-108"); }],
  ["the headline", async (now) => { await now.tool("headline"); await write(now, "write-headline-1", '[data-te-control="head-line1"]', '[aria-label="บรรทัดแรก"]', "แมวไม่ยอมตื่น"); }],
  ["the logo", async (now) => { await now.tool("logo"); await now.file('[aria-label="เลือกไฟล์โลโก้"]', LOGO_FILE); await until(now.page, () => window.model.logo.value?.enabled === true && !window.model.logo.file.saving); await land(now.page); }],
  ["the song", async (now) => { await now.tool("music"); await now.tap("ไม่ใส่เพลง"); }],
  ["a whole style", async (now) => { await now.tool("style"); await now.tap("[data-te-control^=style-pack-]", 1); }],
];

for (const [where, size] of [["a computer", COMPUTER], ["a phone", PHONE]] as const) check("The whole way on " + where, async () => {
  const clip = await studio.clip(OWN);
  const opened = await visit(clip, { size });
  const { page } = opened;
  const now = hands(page);
  await watched(page, where, async () => {
    const story = [await seen(page)];
    for (const [name, edit] of EDITS) {
      await edit(now);
      await now.closeTool();
      story.push(await seen(page));
      assert.notDeepEqual(story.at(-1), story.at(-2), name + " changes the clip");
      assert.equal(await steps(page, "redo"), 0);
    }
    await saved(page);
    assert.equal(await steps(page, "undo"), EDITS.length, "each edit is one step back");
    assert.deepEqual(await seen(page), story[0], "all taken back: the clip as it was opened");
    assert.equal(await steps(page, "redo"), EDITS.length);
    assert.deepEqual(await seen(page), story.at(-1), "all done again");
    // A style cuts the captions anew out of the script, as in the old editor. Taken back, the written words are there again.
    await all.undo(page);
    await saved(page);
    await opened.again();
    const back = await seen(page);
    assert.deepEqual(back, story.at(-2), "after a reload all of it is there");

    const file = async () => {
      await now.closeTool();
      await now.tap(now.phone ? ".te-ph-go" : ".te-go");
      await now.tap("เริ่มส่งออก");
      await inTheBox(page, "ดาวน์โหลดอีกครั้ง");
    };
    await now.card("caption-6");
    await now.seek(6_900);
    const card = await chosen(page);
    const place = async () => assert.deepEqual([await clock(page), await chosen(page), await page.evaluate(() => location.pathname)], [6_900, card, "/video-editor"], "still at the same place");
    /** Not only the line: the film under it as well. */
    const filmToo = () => page.waitForFunction(() => { const film = window.clip.player.videoRef.current!; return !film.seeking && film.readyState > 1 && Math.abs(film.currentTime * 1_000 - window.model.transport.clock.now()) < 60; });
    await place();
    await file();
    const first = JSON.stringify(lastFile(clip));
    for (const words of ["แมวตื่นสาย", "แมวไม่ยอมตื่น"]) assert.ok(first.includes(words), words + " is in the file");
    await place();
    await filmToo();
    await page.keyboard.press("Escape");
    await land(page);
    await place();
    assert.equal(await now.there(".te-file"), false);
    // The pictures are in the film now: what is seen is the same, and nothing waits any more.
    const after = await seen(page);
    assert.deepEqual([after.captions, after.look, after.headline, after.logo, after.isOn, after.lasts], [back.captions, back.look, back.headline, back.logo, back.isOn, back.lasts]);
    assert.deepEqual(after.windows.map(({ startMs, endMs, waits }) => [startMs, endMs, waits]), back.windows.map(({ startMs, endMs }) => [startMs, endMs, null]));

    await now.tool("subtitle");
    if (!now.phone && !await now.there(".te-rw-input")) await now.tap(".te-rw.is-on, .te-rw[aria-current=true]");
    await write(now, "write-caption", ".te-rw-input", '[aria-label="ข้อความซับ"]', "แก้หลังส่งออก");
    await place();
    await file();
    assert.ok(JSON.stringify(lastFile(clip)).includes("แก้หลังส่งออก"));
    assert.equal((await clip.jobs("export")).filter(({ status }) => status === "done").length, 2);
    await place();
    await saved(page);
    assert.deepEqual(await wide(page), []);
  });
  await opened.close();
});

// ── 2. By keyboard alone ───────────────────────────────────────────────────

/** Tab until this has the focus, as a person who has no mouse. */
async function reach(page: Page, what: string, back = false) {
  const past: string[] = [];
  const is = () => page.evaluate((wanted) => {
    const at = document.activeElement as HTMLElement | null;
    const words = (at?.innerText ?? "").replace(/\u2060/g, "").replace(/\s+/g, " ").trim();
    let fits = false;
    try { fits = at?.matches(wanted) ?? false; } catch { /* words, no selector */ }
    return [fits || at?.getAttribute("aria-label") === wanted || words === wanted || (words !== "" && words.startsWith(wanted)), at?.getAttribute("aria-label") ?? words.slice(0, 30)] as const;
  }, what);
  for (let turn = 0; turn < 220; turn += 1) {
    const [there, name] = await is();
    if (there) return;
    past.push(name);
    if (back) await page.keyboard.down("Shift");
    await page.keyboard.press("Tab");
    if (back) await page.keyboard.up("Shift");
  }
  throw new Error(`Tab never comes to "${what}": ${[...new Set(past)].join(" | ")}`);
}
check("By keyboard alone: each kind of edit, undo and the file", async () => {
  const clip = await studio.clip(OWN);
  const opened = await visit(clip, { size: COMPUTER });
  const { page } = opened;
  await page.evaluate(() => { (window as unknown as { pressed: number }).pressed = 0; addEventListener("pointerdown", () => { (window as unknown as { pressed: number }).pressed += 1; }, true); });
  await watched(page, "keyboard", async () => {
    const press = async (...names: KeyInput[]) => { for (const name of names) await page.keyboard.press(name); await land(page); };
    const go = async (what: string, ...names: KeyInput[]) => { await reach(page, what); await press(...names); };
    const write = async (words: string) => { await page.keyboard.down("Control"); await page.keyboard.press("KeyA"); await page.keyboard.up("Control"); await page.keyboard.type(words); await land(page); };
    let before = await seen(page);
    const changed = async (name: string) => { const next = await seen(page); assert.notDeepEqual(next, before, name); before = next; };
    const start = before;

    // The film: played, wound by a second, stopped.
    await press("ArrowRight", "ArrowRight");
    assert.equal(await clock(page), 2_000);
    await press("Space");
    await until(page, () => window.model.transport.playing);
    await press("Space");
    await until(page, () => !window.model.transport.playing);

    // A row of the timeline is one stop; up and down go from card to card.
    await go('.tr-card[data-card-id^="caption-"]', "Enter", "ArrowDown", "ArrowDown");
    const at = await chosen(page);
    assert.match(at ?? "", /^caption-/);
    await reach(page, `.tr-edge[data-card-id="${at}"][data-edge="end"]`);
    await reach(page, '[data-te-command="caption-delete"]', true);
    await press("Enter");
    await changed("a caption is deleted");
    await go('.tr-card[data-card-id="picture-0"], .tr-card[data-card-id^="picture-"]', "Enter");
    const picture = await chosen(page);
    const width = () => page.evaluate((id) => { const card = window.model.rows.pictures.cards.find((one) => one.id === id)!; return card.endMs - card.startMs; }, picture);
    const wide = await width();
    await go('[data-te-command="picture-shorter"]', "Enter");
    assert.ok(await width() < wide, "a picture is made shorter by its command");
    await changed("a picture is shorter");
    await reach(page, `.tr-edge[data-edge="end"]`);
    await press("ArrowRight", "ArrowRight");
    await changed("the end of a card is moved by arrows");

    // The tools: one stop for all six, arrows go from one to the next. The style first: it cuts the captions anew.
    const tool = async (name: string) => {
      await reach(page, "[data-te-tab]");
      for (let turn = 0; turn < 6 && !await page.evaluate((tab) => document.activeElement?.getAttribute("data-te-tab") === tab, name); turn += 1) await press("ArrowDown");
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-te-tab")), name);
      await press("Enter");
    };
    await tool("style");
    await go("[data-te-control^=style-pack-]:not([aria-pressed=true])", "Enter");
    await changed("a style is chosen");

    // The list: a caption is written.
    await reach(page, ".te-rw");
    await press("Enter");
    await reach(page, ".te-rw-input");
    await write("เขียนด้วยแป้น");
    await press("Enter");
    await changed("a caption is written");

    await tool("subtitle");
    await go("[data-te-control=sub-tab-1]", "Enter");
    await go("[data-te-control=sub-size-108], [data-te-control=sub-size-56]", "Space");
    await changed("the captions have another size");
    await tool("headline");
    await reach(page, '[data-te-control="head-line1"]');
    await write("พาดหัวจากแป้น");
    await changed("a headline is written");
    await tool("logo");
    const choosing = page.waitForFileChooser();
    await go("เพิ่มไฟล์", "Enter");
    await (await choosing).accept([LOGO_FILE]);
    await until(page, () => window.model.logo.value?.enabled === true && !window.model.logo.file.saving);
    await changed("a logo is on the clip");
    await tool("music");
    await go("ไม่ใส่เพลง", "Enter");
    await changed("the song is out");
    await tool("picture");
    // The picture under the red line is chosen with its tool.
    await go("[aria-label^='stock ']", "Enter");
    await until(page, () => window.model.picture.windows.some(({ edit }) => edit?.src != null));
    await changed("another picture");

    const last = await seen(page);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const held = async (key: KeyInput) => { await page.keyboard.down("Control"); await page.keyboard.press(key); await page.keyboard.up("Control"); await land(page); };
    let back = 0;
    for (; await page.evaluate(() => window.model.history.undo.available); back += 1) { await held("KeyZ"); assert.ok(back < 40); }
    assert.deepEqual(await seen(page), start, "Ctrl Z leads back to the start");
    for (let turn = 0; turn < back; turn += 1) await held("KeyY");
    assert.deepEqual(await seen(page), last);
    await saved(page);

    await go(".te-go", "Enter");
    await reach(page, "เริ่มส่งออก");
    await press("Enter");
    await inTheBox(page, "ดาวน์โหลดอีกครั้ง");
    for (const words of ["เขียนด้วยแป้น", "พาดหัวจากแป้น"]) assert.ok(JSON.stringify(lastFile(clip)).includes(words), words);
    await press("Escape");
    await page.waitForFunction(() => !document.querySelector(".te-file")?.checkVisibility());
    assert.ok(await page.evaluate(() => document.activeElement?.matches(".te-go")), "the focus is back where the box was opened");
    assert.equal(await page.evaluate(() => (window as unknown as { pressed: number }).pressed), 0, "no mouse was used");
  });
  await opened.close();
});

// ── 3. The presses the design was tried with ───────────────────────────────

for (const [device, size] of [["computer", COMPUTER], ["phone", PHONE]] as const) {
  check("Words written for an AI picture stay while the page is open, for each picture its own: " + device, async () => {
    const clip = await studio.clip(OWN);
    const { page, close } = await visit(clip, { size, moving: true });
    const now = hands(page);
    const field = '[aria-label="เล่าภาพที่อยากได้"]';
    const written = () => page.$eval(field, (one) => (one as HTMLInputElement).value);
    const away = () => now.tap(now.phone ? ".te-ph-panel-done" : "[data-te-tab=music]");
    const open = async (picture: string) => {
      await now.card(picture);
      await now.tool("picture");
      await now.tap('[aria-label="ภาพ AI"]');
    };
    await open("picture-0");
    await now.type(field, "แมวสวมหมวกนั่งริมหน้าต่าง");
    await away();
    assert.equal(await page.$(field), null, "the tool is closed");
    await open("picture-1");
    assert.equal(await written(), "", "another picture begins without words");
    await away();
    await open("picture-0");
    assert.equal(await written(), "แมวสวมหมวกนั่งริมหน้าต่าง");
    await close();
  });
}

// A picture that comes late belongs to the place it was asked for, whatever number that place has by then.

type LateKind = "stock" | "upload" | "ai";
/** `ask` asks for a picture for the chosen place. Its answer waits for `arrive`. */
async function late(kind: LateKind, { edit, answer: other, netErrors }: { edit?: (clip: StudioClip) => Promise<void>; answer?: (clip: StudioClip) => Answerer; netErrors?: boolean } = {}) {
  const clip = await studio.clip(CLIP);
  await edit?.(clip);
  const gate = Promise.withResolvers<void>();
  const orders: Record<string, unknown>[] = [];
  const got: { src?: string } = {};
  const answers = other?.(clip) ?? clip.answer;
  const opened = await visit(clip, { netErrors, answer: async (request) => {
    const answer = await answers(request);
    if (request.method !== "POST" || !/broll-window\/(select|upload|generate)$/.test(request.path)) return answer;
    if (request.path.endsWith("/generate")) orders.push(request.body as Record<string, unknown>);
    if (got.src) return answer;
    got.src = (answer as { body: { src: string } }).body.src;
    await gate.promise;
    return answer;
  } });
  const { page } = opened;
  const now = hands(page);
  /** By where they begin: that is what a person sees of them. */
  const pictures = () => page.evaluate(() => Object.fromEntries(window.model.picture.windows.map(({ startMs, picture }) => [startMs, picture?.src ?? null])));
  const ask = async () => {
    await now.tool("picture");
    if (kind === "stock") await now.tap('[aria-label="stock coffee-comic"]');
    else if (kind === "upload") await now.file('.te-picture input[type="file"]', LOGO_FILE);
    else { await now.tap('[aria-label="ภาพ AI"]'); await now.tap("สร้าง "); await now.tap("สร้างเลย"); }
    for (const end = Date.now() + 6_000; !got.src;) { assert.ok(Date.now() < end, "it was asked for"); await land(page); }
  };
  const arrive = async () => {
    gate.resolve();
    await page.waitForFunction(() => !["กำลังเปลี่ยนภาพ", "กำลังอัปโหลด", "กำลังสร้างภาพ"].some((words) => document.querySelector(".te-picture")?.textContent?.includes(words)));
    await land(page);
  };
  const openOrders = () => page.evaluate(() => Object.keys(localStorage).filter((key) => /^(clip-ai-picture|timeline-picture):/.test(key)).length);
  const file = async () => {
    const before = await page.evaluate(() => window.clip.baseJobId);
    await now.tap(".te-go");
    await now.tap("เริ่มส่งออก");
    await until(page, (was) => window.clip.baseJobId !== was && !window.clip.puttingPicturesIn, before);
    await inTheBox(page, "ดาวน์โหลดอีกครั้ง");
  };
  return { ...opened, clip, now, orders, pictures, ask, arrive, openOrders, file, made: () => got.src! };
}
const GONE = /^ช่องเดิมไม่อยู่แล้ว/;

for (const kind of ["stock", "upload", "ai"] as const) {
  check(`A picture comes late (${kind}): the others went into the clip meanwhile, and it goes to its own place`, async () => {
    const { clip, page, now, pictures, ask, arrive, openOrders, file, orders, made, close } = await late(kind, { edit: async (one) => {
      const half = one.stock("news");
      await one.agent((draft) => { draft.windowEdits = [{ index: 6, src: half, clipDuration: 7, replacementKind: "stock", splitFrom: 1, start: 4.5 } as never]; });
    } });
    const before = await pictures();
    assert.equal(Object.keys(before).length, 7);
    await now.card("picture-2");
    await ask();
    await file();
    assert.deepEqual(await pictures(), before);
    await arrive();
    await saved(page);
    assert.deepEqual(await pictures(), { ...before, 6000: made() });
    assert.deepEqual([orders.length, clip.paid.length, await openOrders()], kind === "ai" ? [1, 1, 0] : [0, 0, 0]);
    await close();
  });

  check(`A picture comes late (${kind}): a half before it was deleted meanwhile, and it goes to its own half`, async () => {
    const { page, now, pictures, ask, arrive, made, close } = await late(kind);
    for (const [picture, at] of [["picture-1", 4_500], ["picture-3", 10_500]] as const) { await now.card(picture); await now.seek(at); await now.command("picture-split"); }
    const before = await pictures();
    await ask();
    await now.card("picture-1-2");
    assert.equal(await all.command(page, "picture-delete"), null);
    await arrive();
    await saved(page);
    const { 4500: _gone, ...others } = before;
    assert.deepEqual(await pictures(), { ...others, 10500: made() });
    await close();
  });

  check(`A picture comes late (${kind}) and its place is gone: no other place gets it, and it is kept`, async () => {
    const { clip, page, now, pictures, ask, arrive, openOrders, orders, made, close } = await late(kind);
    const before = await pictures();
    await now.card("picture-1");
    await now.seek(4_500);
    await now.command("picture-split");
    await ask();
    await all.undo(page);
    await arrive();
    assert.match(await all.said(page) ?? "", GONE);
    assert.deepEqual(await pictures(), before);
    await now.card("picture-1");
    await now.tool("picture");
    if (kind === "ai") {
      assert.equal(await openOrders(), 1);
      await now.tap("ภาพที่สั่งไว้รออยู่");
      await now.tap("ใส่ภาพนี้");
    } else {
      await now.tap("ใช้ซ้ำจากคลิปนี้");
      await now.tap(`[data-reuse="${made()}"]`);
    }
    await until(page, (src) => window.model.picture.windows[1]?.picture?.src === src, made());
    await saved(page);
    assert.deepEqual(await pictures(), { ...before, 3000: made() });
    assert.deepEqual([clip.paid.length, await openOrders(), orders.length < 2 || JSON.stringify(orders[1]) === JSON.stringify(orders[0])], [kind === "ai" ? 1 : 0, 0, true]);
    await close();
  });
}

// The two possible deletions at zero have exactly the same times and window numbers.
for (const kind of ["stock", "ai"] as const) for (const side of [0, 1]) {
  check(`Opposite deletions (${kind}, requested ${side ? "right" : "left"}): the last deletion wins through undo and redo`, async () => {
    const { clip, page, now, ask, arrive, pictures, made, openOrders, close } = await late(kind);
    const remove = async (at: number) => {
      await all.choose(page, "pictures", at);
      assert.equal(await all.command(page, "picture-delete"), null);
    };
    await now.card("picture-0");
    await now.seek(1_500);
    await now.command("picture-split");
    await saved(page);
    await all.choose(page, "pictures", side);
    await ask();
    await remove(1 - side);
    await all.undo(page);
    await all.redo(page);
    await all.undo(page);
    await remove(side);
    await all.undo(page);
    await all.redo(page);
    await saved(page);
    const before = await pictures();
    await arrive();
    await saved(page);
    assert.deepEqual(await pictures(), before);
    assert.match(await all.said(page) ?? "", GONE);
    assert.equal(clip.paid.length, kind === "ai" ? 1 : 0);
    assert.equal(await openOrders(), clip.paid.length);
    await now.card("picture-0");
    await now.tool("picture");
    if (kind === "ai") await now.find("ภาพที่สั่งไว้รออยู่");
    else {
      await now.tap("ใช้ซ้ำจากคลิปนี้");
      assert.ok(await page.$(`[data-reuse="${made()}"]`));
    }
    await close();
  });
}

const NO_PLACE = "ภาพ AI ที่สั่งไว้ไม่มีช่วงให้วางแล้ว";
check("Paid AI without a row: dismiss, undo and use the same order", async () => {
  const { clip, page, now, ask, arrive, made, pictures, orders, openOrders, close } = await late("ai");
  await all.choose(page, "pictures", 1);
  await ask();
  assert.equal(await all.command(page, "picture-delete"), null);
  await saved(page);
  await arrive();
  await until(page, (words) => document.querySelector(".te-notice-words")?.textContent === words, NO_PLACE);
  await now.tap("ไม่ใช้");
  assert.equal(await openOrders(), 1);
  await all.undo(page);
  await now.card("picture-1");
  await now.tool("picture");
  await now.tap("ภาพที่สั่งไว้รออยู่");
  await now.tap("ใส่ภาพนี้");
  await until(page, (src) => window.model.picture.windows[1]?.picture?.src === src, made());
  await saved(page);
  assert.equal((await pictures())[3000], made());
  assert.equal(await openOrders(), 0);
  assert.ok(orders.every((order) => order.requestId === orders[0].requestId));
  assert.equal(clip.paid.length, 1);
  await close();
});

check("Paid AI without a row: another scene at identical times, export, reload and download the original", async () => {
  const { clip, page, now, ask, arrive, file, again, pictures, orders, close } = await late("ai");
  await all.choose(page, "pictures", 1);
  await ask();
  assert.equal(await all.command(page, "picture-delete"), null);
  await all.choose(page, "pictures", 0);
  await act(page, (m) => m.transport.seek(3_000));
  assert.equal(await all.command(page, "picture-split"), null);
  await act(page, (m, src) => m.picture.choose(6, { kind: "stock", src, keyword: "news", clipDuration: 7 }), clip.stock("compare"));
  await saved(page);
  await file();
  const before = await pictures();
  assert.ok(before[3000]);
  await arrive();
  await until(page, (words) => document.querySelector(".te-notice-words")?.textContent === words, NO_PLACE);
  assert.deepEqual(await pictures(), before);
  // An older browser record identifies the home by time alone across jobs.
  const id = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((key) => key.startsWith("clip-ai-picture:"))!;
    const order = JSON.parse(localStorage.getItem(key)!);
    delete order.home.origin;
    localStorage.setItem(key, JSON.stringify(order));
    return order.made.imageJobId;
  });
  // The project is still on its way after the export. Reloaded before its answer, the page asks about two versions.
  await saved(page);
  await again();
  await until(page, (words) => document.querySelector(".te-notice-words")?.textContent === words, NO_PLACE);
  await all.choose(page, "pictures", 1);
  await now.tool("picture");
  assert.ok(!await page.evaluate(() => document.querySelector(".te-picture")?.textContent?.includes("ภาพที่สั่งไว้รออยู่")));
  const { existsSync, mkdtempSync, readFileSync } = await import("node:fs");
  const downloadPath = mkdtempSync(join(process.cwd(), "download-"));
  const client = await page.createCDPSession();
  await client.send("Browser.setDownloadBehavior", { behavior: "allow", browserContextId: page.browserContext().id, downloadPath });
  await now.tap("บันทึกภาพลงเครื่อง");
  const downloaded = join(downloadPath, "ai-image.png");
  for (const end = Date.now() + 6_000; !existsSync(downloaded);) {
    assert.ok(Date.now() < end, "the browser saved the image");
    await land(page);
  }
  assert.deepEqual(readFileSync(downloaded), readFileSync(LOGO_FILE));
  const other = await studio.clip(CLIP);
  const denied = await other.answer({ method: "GET", path: "/api/videos/broll-window/generate", query: "?imageJobId=" + id, body: null });
  assert.equal(denied?.status, 404);
  await now.tap("ไม่ใช้");
  await again();
  assert.ok(!await page.evaluate((words) => document.body.textContent?.includes(words), NO_PLACE));
  assert.deepEqual([orders.length, clip.paid.length], [1, 1]);
  await close();
});

check("The server refuses an AI picture: its order stays, also after a reload, and brings the same picture without another payment", async () => {
  let refuse = true;
  const { clip, page, now, pictures, ask, arrive, openOrders, orders, made, close } = await late("ai", { netErrors: true, answer: (one) => async (request) => {
    if (refuse && request.method === "PUT" && JSON.stringify(request.body).includes('"ai"')) return { status: 400, body: { error: "invalid_window_media" } };
    return one.answer(request);
  } });
  const before = await pictures();
  await now.card("picture-2");
  await ask();
  await arrive();
  await until(page, () => window.model.save.state === "unsaved");
  assert.deepEqual([(await pictures())[6000], await openOrders()], [made(), 1], "only a picture that the server has ends its order");
  // The copy this browser keeps of the pictures goes too: only the order is left.
  await page.evaluateOnNewDocument(() => { for (const key of Object.keys(localStorage)) if (!/^(clip-ai-picture|timeline-picture):/.test(key)) localStorage.removeItem(key); });
  page.once("dialog", (dialog) => void dialog.accept());
  refuse = false;
  await page.reload();
  await all.ready(page);
  assert.deepEqual(await pictures(), before);
  await now.card("picture-2");
  await now.tool("picture");
  await now.tap("ภาพที่สั่งไว้รออยู่");
  await now.tap("ใส่ภาพนี้");
  await until(page, (src) => window.model.picture.windows[2]?.picture?.src === src, made());
  await saved(page);
  assert.deepEqual([orders[1], clip.paid.length, await pictures(), await openOrders()], [orders[0], 1, { ...before, 6000: made() }, 0]);
  await close();
});

check("The design's own presses: list, clip and timeline say the same, each command names what it will do", async () => {
  const clip = await studio.clip(OWN);
  const opened = await visit(clip, { size: COMPUTER, moving: true });
  const { page } = opened;
  const now = hands(page);
  await watched(page, "presses", async () => {
    const list = () => page.evaluate(() => document.querySelector(".te-list [data-caption-id][data-selected=true]")?.getAttribute("data-caption-id") ?? null);
    // Played: the list goes along, and stops where it was stopped.
    await now.tap("เล่น");
    await until(page, () => window.model.transport.clock.now() > 2_000);
    await page.keyboard.press("Space");
    await until(page, () => !window.model.transport.playing);
    const at = await clock(page);
    const spoken = await page.evaluate((ms) => window.model.words.captions.findIndex((one) => one.startMs <= ms && ms < one.endMs) + 1, at);
    await page.waitForFunction((id) => document.querySelector(".te-rw-now")?.getAttribute("data-caption-id") === id, {}, "caption-" + spoken);

    // One press on a caption: card, list and red line.
    await now.tap('.tr-card[data-card-id="caption-6"]');
    assert.deepEqual([await chosen(page), await list()], ["caption-6", "caption-6"]);
    const span = await page.evaluate(() => window.model.words.captions[5]!);
    const now6 = await clock(page);
    assert.ok(now6 >= span.startMs && now6 < span.endMs, "the red line stands in the chosen card");
    // The row in the list does the same.
    await now.tap('.te-rw[data-caption-id="caption-3"]');
    assert.equal(await chosen(page), "caption-3");

    // What a command would do is shown before it is pressed, and nothing has changed after it.
    const still = await seen(page);
    const remove = await now.find('[data-te-command="caption-delete"]');
    await remove.hover();
    await page.waitForFunction(() => document.body.innerText.replace(/\u2060/g, "").includes("ถ้ากดลบ"));
    await page.mouse.move(720, 30);
    await page.waitForFunction(() => !document.body.innerText.replace(/\u2060/g, "").includes("ถ้ากดลบ"));
    assert.deepEqual(await seen(page), still);

    // An edge that is pulled says by how much, and one undo brings it back.
    await now.tap('.tr-card[data-card-id="picture-2"]');
    const edge = await now.find('.tr-edge[data-card-id="picture-2"][data-edge="end"]');
    const box = (await edge.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 4 });
    await land(page);
    assert.match(await page.evaluate(() => document.querySelector<HTMLElement>(".te-line")!.innerText.replace(/\u2060/g, "")), /\+\d\.\d/);
    await page.mouse.up();
    await land(page);
    assert.notDeepEqual(await seen(page), still);
    await now.tap('[aria-label="ย้อนกลับ"]');
    assert.deepEqual((await seen(page)).windows, still.windows);

    // One place for one command: none stands twice on the page.
    for (const id of ["picture-1", "caption-2", "headline-0", "music-0"]) {
      await now.tap(`.tr-card[data-card-id="${id}"]`);
      const names = await page.$$eval("[data-te-command]", (found) => found.filter((one) => (one as HTMLElement).checkVisibility()).map((one) => one.getAttribute("data-te-command")));
      assert.ok(names.length > 1, id + " has commands");
      assert.equal(new Set(names).size, names.length, `${id}: ${names}`);
    }

    // The commands are for what the open tool is about. What is chosen already stays, and the red line stands still.
    await now.card("caption-2");
    const line = () => page.evaluate(() => window.model.transport.clock.now());
    const stood = await line();
    for (const [tab, chosen] of [["subtitle", "captions caption-2"], ["picture", "pictures picture-0"], ["headline", "headline headline-0"], ["music", "music music-0"], ["logo", null], ["subtitle", "captions caption-2"], ["style", null]] as const) {
      await now.tap(`[data-te-tab=${tab}]`);
      assert.deepEqual(await page.evaluate(() => { const it = window.model.selection; return [window.model.panel.tab, it && it.row + " " + it.id]; }), [tab, chosen]);
      assert.equal(await line(), stood, tab);
    }

    // The words are pulled up in the clip: another place, one step back, and nothing of the old editor's violet over them.
    const place = () => page.evaluate(() => window.model.subtitle.look.verticalPos);
    const low = await place();
    await now.drag(".te-stage-sub-drag > *", 0, -60);
    assert.ok(await place() < low - 5, "the words stand higher");
    assert.equal(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".te-stage-sub-drag *, .te-stage-head-drag *")].some((one) => one.checkVisibility() && one.children.length === 0 && one.innerText.includes("ลาก"))), false);
    await now.tap('[aria-label="ย้อนกลับ"]');
    assert.equal(await place(), low);

    // Rows: off and on again, seen in the clip.
    for (const row of ["ซับ", "พาดหัว"]) {
      const shown = () => page.evaluate(() => [window.clip.player.layerVisibility.subtitles, window.model.headline.value.enabled] as const);
      const first = await shown();
      await now.tap(`[data-te-switch][role=switch][aria-label="${row}"]`);
      assert.notDeepEqual(await shown(), first, row);
      await now.tap(`[data-te-switch][role=switch][aria-label="${row}"]`);
      assert.deepEqual(await shown(), first, row);
    }

    // The box closes without starting anything, twice.
    for (let turn = 0; turn < 2; turn += 1) {
      await now.tap(".te-go");
      await now.find("เริ่มส่งออก");
      await page.keyboard.press("Escape");
      await land(page);
    }
    assert.equal((await clip.jobs("export")).length, 0);
    // The name can be typed.
    await now.type("input.te-nm", "แมวตื่นสาย");
    await page.keyboard.press("Enter");
    await saved(page);
    // "Saved" can still be the answer to the save before this one: the name itself is waited for.
    for (let tries = 0; tries < 50 && (await clip.row()).title !== "แมวตื่นสาย"; tries += 1) await new Promise((next) => setTimeout(next, 100));
    assert.equal((await clip.row()).title, "แมวตื่นสาย");
    await now.seek(6_500);
    for (const [width, height] of [[1440, 900], [1280, 720], [1180, 820], [1024, 768], [768, 1024], [390, 844], [360, 640]] as const) {
      await page.setViewport({ width, height });
      await land(page);
      assert.deepEqual(await wide(page), [], `${width} wide`);
      // The other layout has a film of its own: it stands where the red line is.
      await page.waitForFunction(() => { const film = window.clip.player.videoRef.current!; return film.readyState > 1 && !film.seeking && Math.abs(film.currentTime * 1_000 - 6_500) < 60 && Math.abs(window.model.transport.clock.now() - 6_500) < 60; }, { timeout: 15_000 });
    }
  });
  await opened.close();
});

// ── 4. No control does nothing ─────────────────────────────────────────────

/** Leads out of the page, starts a file, or opens the computer's own window: tried in the checks of their own. */
const ELSEWHERE = /^(กลับ|ไฟล์ของฉัน|เพิ่มไฟล์|เปลี่ยนไฟล์|เพิ่มเพลง|เพิ่มภาพ|ใช้ไฟล์ของฉัน|เริ่มส่งออก|สคริปต์|เสียงและภาพ|ดูแพ็กเกจ)/;
for (const [where, size] of [["a computer", COMPUTER], ["a phone", PHONE]] as const) check("No control does nothing, on " + where, async () => {
  const clip = await studio.clip(OWN);
  const opened = await visit(clip, { size, answer: async (request) => request.path === "/api/videos/headline-hook-suggestions" ? { status: 200, body: { suggestions: [{ headline: "แมวนอนเก่ง", subheadline: "กว่าใคร" }, { headline: "หมาเฝ้าบ้าน" }] } } : clip.answer(request) });
  const { page } = opened;
  const now = hands(page);
  /** Whatever a press has opened is closed: lists, rows, writing, the whole picture, a tool. */
  const home = async () => {
    for (let turn = 0; turn < 5; turn += 1) {
      const open = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.te-ph-done, [aria-label="กลับไปหน้าตัดต่อ"]')].find((one) => one.checkVisibility() && !one.closest("[inert]"))?.click() ?? null);
      await land(page);
      if (open === null && !await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.te-ph-done, [aria-label="กลับไปหน้าตัดต่อ"]')].some((one) => one.checkVisibility()))) return;
    }
  };
  const dead: string[] = [];
  let last = "";
  let tried = 0;
  await watched(page, "dead " + where, async () => {
    const places: [string, () => Promise<void>][] = [
      ["a picture", async () => { await now.card("picture-1"); }], ["a caption", async () => { await now.card("caption-2"); }],
      ...(["style", "picture", "subtitle", "headline", "logo", "music"] as const).map((tab): [string, () => Promise<void>] => [tab, async () => { await now.card("picture-1"); await now.tool(tab, true); }]),
    ];
    for (const [name, go] of places) {
      const goThere = async () => { await home(); await steps(page, "undo"); await go().catch((error: Error) => { throw new Error(`${name}, after "${last}": ${error.message}`); }); };
      await goThere();
      const found = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=switch], [role=tab], summary")].filter((one) => one.checkVisibility() && !(one as HTMLButtonElement).disabled && !one.closest("[inert]") && !one.matches(".tr-edge")).map((one, at) => {
        one.setAttribute("data-tried", String(at));
        return { at, name: (one.getAttribute("aria-label") ?? one.innerText).replace(/\u2060/g, "").replace(/\s+/g, " ").trim(), id: one.getAttribute("data-te-control") ?? one.getAttribute("data-card-id"), on: ["aria-pressed", "aria-selected", "aria-checked"].some((key) => one.getAttribute(key) === "true") && one.getAttribute("role") !== "switch" };
      }));
      for (const one of found) {
        const key = one.id ?? one.name;
        if (one.on || ELSEWHERE.test(one.name) || done.has(where + key)) continue;
        done.add(where + key);
        const gone = await page.evaluate((at) => !document.querySelector(`[data-tried="${at}"]`)?.isConnected, one.at);
        if (gone) { await goThere(); }
        const did = await page.evaluate(async (at, words) => {
          const it = document.querySelector<HTMLElement>(`[data-tried="${at}"]`)
            ?? [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=switch], [role=tab], summary")].find((each) => each.checkVisibility() && (each.getAttribute("aria-label") ?? each.innerText).replace(/\u2060/g, "").replace(/\s+/g, " ").trim() === words);
          if (!it) return "not there any more";
          let changes = 0;
          const watch = new MutationObserver((all) => { changes += all.length; });
          watch.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
          const [model, at0, focus] = [window.model, window.model.transport.clock.now(), document.activeElement];
          it.click();
          for (let turn = 0; turn < 30 && !changes && window.model === model && document.activeElement === focus && window.model.transport.clock.now() === at0; turn += 1) await new Promise((next) => setTimeout(next, 16));
          watch.disconnect();
          return changes || window.model !== model || document.activeElement !== focus || window.model.transport.clock.now() !== at0 ? "" : "nothing";
        }, one.at, one.name);
        tried += 1;
        last = one.name || one.id || "";
        if (did === "nothing") { dead.push(`${name}: ${one.name || one.id}`); if (process.env.CLIP_SHOTS) await page.screenshot({ path: `${process.env.CLIP_SHOTS}/flow-nothing-${dead.length}.png` }); }
        // Whatever opened is closed again, and a film that runs is stopped.
        await page.evaluate(() => { if (window.model.transport.playing) window.model.transport.pause(); });
        if (await page.evaluate(() => document.querySelector("[aria-modal=true], .te-mp, .te-file") !== null)) { await page.keyboard.press("Escape"); await land(page); }
        if (await page.evaluate(() => !document.querySelector("[data-clip-page=detailed]"))) { await page.evaluate((to) => window.__go(to), all.addressOf(clip)); await all.ready(page); await goThere(); }
      }
    }
    assert.deepEqual(dead, []);
    assert.ok(tried > 60, tried + " controls were pressed");
  });
  await opened.close();
});
const done = new Set<string>();

// ── Two versions of the project ────────────────────────────────────────────

// The answer to the choice is slow, or fails first. Until it is there nothing can be changed, or the chosen version stands there already.
for (const [device, size] of [["computer", COMPUTER], ["phone", PHONE]] as const) for (const choice of ["mine", "newest"] as const) for (const how of ["slow", "fails"] as const) {
  check(`two versions, "${choice}", and the server is ${how === "slow" ? "slow" : "failing at first"}: what is typed next goes onto the chosen one (${device})`, async () => {
    const clip = await studio.clip(CLIP);
    const words = { mine: "ของหน้าต่างนี้", newest: "ของอีกหน้าต่าง" }[choice];
    let trouble = false;
    const { page, close } = await visit(clip, {
      size, netErrors: true,
      answer: async (request) => {
        const hit = trouble && (choice === "mine" ? request.method === "PATCH" && request.path === "/api/editor-projects/" + clip.id : request.path.startsWith("/api/videos/jobs/"));
        if (hit && how === "fails") return { status: 500, body: {} };
        if (hit) await new Promise((done) => setTimeout(done, 1_900));
        return clip.answer(request);
      },
    });
    const theirs = { ...JSON.parse((await clip.row()).draftJson!), headlineHook: { enabled: true, headline: "ของอีกหน้าต่าง" } };
    await studio.prisma.editorProject.update({ where: { id: clip.id }, data: { draftJson: JSON.stringify(theirs), draftRevision: { increment: 1 } } });
    await act(page, (model) => { model.headline.set({ headline: "ของหน้าต่างนี้", enabled: true }); });
    await until(page, () => window.model.conflict !== null);
    trouble = true;
    /** A person types at once, whatever the page shows: one letter more in what stands there. */
    const typed = () => act(page, (model) => {
      const [before, asks] = [model.headline.value.headline, model.conflict !== null];
      model.headline.set({ headline: before + "!" });
      return { asks, before, after: model.headline.value.headline, save: model.save.state };
    });
    await act(page, ({ conflict }, mine) => (mine ? conflict!.keepMine() : conflict!.takeNewest()), choice === "mine");
    if (choice === "mine") {
      const at = await typed();
      assert.deepEqual([at.asks, at.after], [true, at.before], "nothing is changed before the server has the answer");
      assert.notEqual(at.save, "saved");
      if (how === "fails") {
        await until(page, () => window.model.conflict?.busy === null);
        assert.ok(await act(page, ({ conflict }) => conflict!.error || conflict!.refresh), "it is said, and there is a way to try again");
        trouble = false;
        if (await act(page, ({ conflict }) => conflict!.refresh !== null)) {
          await act(page, ({ conflict }) => conflict!.refresh!());
          await until(page, () => window.model.conflict !== null && window.model.conflict.refresh === null && window.model.conflict.busy === null);
        }
        await act(page, ({ conflict }) => conflict!.keepMine());
      }
    }
    await until(page, () => window.model.conflict === null);
    assert.equal((await typed()).before, words);
    await act(page, (model) => { model.words.setText(0, "แมวของฉัน"); });
    await new Promise((done) => setTimeout(done, 2_500));
    trouble = false;
    await saved(page);
    const shown = () => act(page, (model) => [model.headline.value.headline, model.words.captions[0]!.text]);
    assert.deepEqual(await shown(), [words + "!", "แมวของฉัน"]);
    assert.equal(JSON.parse((await clip.row()).draftJson!).headlineHook.headline, words + "!");
    await page.reload();
    await ready(page);
    assert.deepEqual(await shown(), [words + "!", "แมวของฉัน"]);
    await close();
  });
}

// ── 5. A slow line ─────────────────────────────────────────────────────────

check("A chosen picture is what the film shows, and the red line is there too, also after playing and stopping elsewhere", async () => {
  const clip = await studio.clip(OWN);
  const opened = await visit(clip, { size: COMPUTER });
  const { page } = opened;
  await watched(page, "chosen picture", async () => {
    const stands = () => page.evaluate(() => { const film = window.clip.player.videoRef.current!; return { film: Math.round(film.currentTime * 1_000), clock: Math.round(window.model.transport.clock.now()), player: Math.round(window.clip.player.timeMs), seeking: film.seeking, paused: film.paused }; });
    const place = await page.evaluate(() => { const { startMs, endMs } = window.clip.windows[1]; return { startMs, endMs }; });
    // The stop comes at another moment between two times the film says, so it is tried more than once.
    const files = Array.from({ length: 8 }, (_, turn) => clip.stock(turn % 2 ? "news" : "compare"));
    for (const [turn, src] of files.entries()) {
      await act(page, (m, at) => { m.transport.seek(at); m.transport.toggle(); }, place.endMs + 1_000);
      await page.waitForFunction((to) => window.model.transport.clock.now() > to, { timeout: 15_000 }, place.endMs + 1_400 + turn * 37);
      await act(page, (m) => m.transport.pause());
      if (turn < 7) await act(page, (m, one) => m.picture.choose(1, { kind: "stock", src: one, keyword: "news", clipDuration: 7 }), src);
      else await act(page, (m) => m.picture.choose(1, { kind: "original" }));
      await new Promise((next) => setTimeout(next, 700));
      const is = await stands();
      const words = `turn ${turn + 1}: ${JSON.stringify(is)}`;
      assert.ok(is.paused && !is.seeking, words);
      assert.ok(Math.abs(is.clock - is.film) < 60 && Math.abs(is.player - is.film) < 60, "the line stands there too, " + words);
      // Past the eight frames in which the picture before it still fades out.
      assert.ok(is.film >= place.startMs + 267 && is.film < place.endMs, "the film stands where the chosen picture is seen alone, " + words);
    }
  });
  await opened.close();
});

check("A slow line: no jump of the red line is lost, and the clock follows the film again after each", async () => {
  const clip = await studio.clip(OWN);
  const opened = await visit(clip, { size: COMPUTER });
  const { page } = opened;
  await watched(page, "slow", async () => {
    await page.setCacheEnabled(false);
    await page.emulateNetworkConditions({ download: 12_000, upload: 12_000, latency: 400 });
    // Loaded anew, so that hardly any of it is there yet.
    await page.evaluate(() => { const film = window.clip.player.videoRef.current!; film.src = film.src.split("?")[0] + "?slow"; film.load(); });
    const film = () => page.evaluate(() => { const one = window.clip.player.videoRef.current!; return { at: Math.round(one.currentTime * 1_000), seeking: one.seeking, clock: Math.round(window.model.transport.clock.now()), player: Math.round(window.clip.player.timeMs), playing: window.model.transport.playing }; });
    /** Waited for, and said by name when it does not come. */
    const comes = (name: string, what: (ms: number) => boolean, ms = 0) => page.waitForFunction(what, { timeout: 25_000 }, ms).catch(async () => { throw new Error(`${name}: ${JSON.stringify(await film())}`); });
    const pause = (ms: number) => new Promise((next) => setTimeout(next, ms));
    const rests = async (ms: number, words: string) => {
      await comes(words, (to) => { const one = window.clip.player.videoRef.current!; return !one.seeking && Math.abs(one.currentTime * 1_000 - to) < 60; }, ms);
      for (const wait of [0, 1_000]) { await pause(wait); const is = await film(); assert.ok(Math.abs(is.clock - ms) < 60 && Math.abs(is.at - ms) < 60 && Math.abs(is.player - ms) < 60, `${words}: ${JSON.stringify(is)}`); }
    };
    // 1 and 2. Pulled quickly over the ruler and let go. On the way no time of the film may take the line back.
    const ruler = (await (await page.$(".te-line"))!.boundingBox())!;
    const y = await page.evaluate(() => { const one = document.querySelector<HTMLElement>(".tr-ruler, [class*=ruler]")!.getBoundingClientRect(); return one.y + one.height / 2; });
    await page.mouse.move(ruler.x + 260, y);
    await page.mouse.down();
    const jumps: number[] = [];
    for (const x of [420, 900, 500, 1_150, 700]) { await page.mouse.move(ruler.x + x, y, { steps: 2 }); jumps.push(await clock(page)); }
    await page.mouse.up();
    assert.ok(new Set(jumps).size >= 4, "the line went along: " + jumps);
    const end = await clock(page);
    for (let turn = 0; turn < 8; turn += 1) { await pause(60); assert.equal(await clock(page), end, "the line stays where the hand left it, while the film is on its way"); }
    await rests(end, "pulled and let go");
    // 3. Played right after a jump.
    await page.evaluate(() => { window.model.transport.seek(12_000); window.model.transport.toggle(); });
    await comes("played after a jump", () => window.model.transport.playing && window.model.transport.clock.now() > 12_600);
    let is = await film();
    assert.ok(Math.abs(is.at - is.clock) < 400, JSON.stringify(is));
    // Arrows while it plays: right, left, right.
    for (const key of ["ArrowRight", "ArrowLeft", "ArrowRight"] as const) await page.keyboard.press(key);
    await comes("arrows while it plays", (from) => { const one = window.clip.player.videoRef.current!; return !one.seeking && window.model.transport.clock.now() > from + 1_000 && Math.abs(one.currentTime * 1_000 - window.model.transport.clock.now()) < 400; }, is.clock);
    await page.evaluate(() => { window.model.transport.pause(); });
    // 4. Into the time after the film, back near its end, and played.
    await page.emulateNetworkConditions(null);
    const lasts = await page.evaluate(() => { const before = window.model.transport.durationMs; window.model.picture.setTailHoldMs(2_000); return before; });
    await land(page);
    await page.evaluate((ms) => { window.model.transport.seek(ms + 1_500); }, lasts);
    await land(page);
    await page.evaluate((ms) => { window.model.transport.seek(ms - 900); window.model.transport.toggle(); }, lasts);
    await comes("into the time after the film", (ms) => window.model.transport.clock.now() > ms + 300, lasts);
    await until(page, () => !window.model.transport.playing);
    // Played again from the end: from the start, and once.
    await page.evaluate(() => { window.jumps = []; window.clip.player.videoRef.current!.addEventListener("seeking", () => window.jumps.push(window.clip.player.videoRef.current!.currentTime)); window.model.transport.toggle(); });
    await comes("played again from the end", () => window.model.transport.playing && window.model.transport.clock.now() > 400 && window.model.transport.clock.now() < 5_000);
    assert.equal((await page.evaluate(() => window.jumps)).length, 1);
    await page.evaluate(() => { window.model.transport.pause(); });
    // 5. The film is taken away in the middle of a jump, and another one comes: the line is not stuck.
    await page.emulateNetworkConditions({ download: 12_000, upload: 12_000, latency: 400 });
    await page.evaluate(() => { window.model.transport.seek(15_000); const one = window.clip.player.videoRef.current!; one.src = one.src.split("?")[0] + "?again"; one.load(); });
    await page.emulateNetworkConditions(null);
    await comes("another film", () => window.clip.player.videoRef.current!.readyState > 1);
    await page.evaluate(() => { window.model.transport.seek(4_000); });
    await rests(4_000, "after another film came");
    await page.evaluate(() => { window.model.transport.toggle(); });
    await comes("played after another film came", () => window.model.transport.clock.now() > 4_700);
    is = await film();
    assert.ok(Math.abs(is.at - is.clock) < 400, JSON.stringify(is));
  });
  await opened.close();
});

const [which, of] = (/^(\d)\/(\d)$/.exec(process.argv[2] ?? "") ?? ["", "1", "1"]).slice(1).map(Number) as [number, number];
checks.forEach(([name, run], at) => { if (at % of === which - 1) harness.check(name, run); });
await harness.finish();
