/** Round two inventory and flow on the full editor. Only the input media and provider answers are fixtures. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync } from "node:fs";
import { land } from "./clip-browser-harness.mts";
import { COMPUTER, PHONE, hands } from "./timeline-hands.mts";
import { CLIP, openTimelineStudio } from "./timeline-studio-harness.mts";

const { studio, harness, check, until, visit, saved, said } = await openTimelineStudio({ whole: true, charges: true });
const paths = ["still", "in", "out", "left", "right", "up"];
const still = "stocks/broll-ai-test-still.mp4";
execFileSync("ffmpeg", ["-v", "error", "-f", "image2", "-loop", "1", "-i", "public/create/ayutthaya/small.jpg",
  "-vf", "scale=1080:1920", "-r", "5", "-t", "1",
  "-pix_fmt", "yuv420p", "-preset", "ultrafast", still]);
cpSync(still, "public/" + still);
const title = '.tr-card[data-row="headline"]';
const edge = (part: string) => `.tr-edge[data-row="headline"][data-edge="${part}"]`;
const voice = '[data-te-switch][aria-label="เสียงพูด"]';
const slider = '.te-voice input[type="range"]';

check("Voice row fits and all Kanit weights load", async () => {
  const { page, close } = await visit(await studio.clip(CLIP));
  try {
    for (const [width, height] of [[1024, 768], [1280, 720]]) {
      await page.setViewport({ width, height });
      await land(page);
      const fits = await page.$eval(voice, button => {
        const label = button.previousElementSibling!;
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getClientRects().length === 1 && range.getBoundingClientRect().right <= button.getBoundingClientRect().left;
      });
      assert.ok(fits, "เสียงพูด on one line at " + width);
    }
    const weights = await page.evaluate(() => [...document.fonts].filter(face => face.family.includes("Kanit")).map(face => face.weight));
    for (const weight of ["600", "700", "800"]) assert.ok(weights.includes(weight), "Kanit " + weight);
  } finally { await close(); }
});

for (const target of ["headline", "slider"]) {
  check("One undo for a held key on the " + target, async () => {
    const clip = await studio.clip({ ...CLIP, draft: { headlineHook: { enabled: true, headline: "แมว", durationMs: 4000, timeChosen: true } } });
    const { page, close } = await visit(clip);
    try {
      const read = () => page.evaluate((which) => which === "slider" ? window.model.music.voiceVolume!.value : window.model.rows.headline.cards[0].endMs, target);
      if (target === "slider") await page.click('[data-te-tab="music"]');
      else await page.click(title);
      await land(page);
      await page.focus(target === "slider" ? slider : edge("end"));
      const before = await read();
      for (let i = 0; i < 22; i++) await page.keyboard.down("ArrowLeft");
      await page.keyboard.up("ArrowLeft");
      await land(page);
      assert.ok(await read() < before, "the key moved it");
      if (target === "slider") {
        assert.ok(await page.evaluate(() => document.activeElement?.matches('input[type="range"]')));
        await page.keyboard.down("Control");
        await page.keyboard.press("z");
        await page.keyboard.up("Control");
      } else await page.click('[aria-label="ย้อนกลับ"]');
      await land(page);
      assert.equal(await read(), before);
    } finally { await close(); }
  });
}

check("Initial movement follows the encoded photo", async () => {
  const { page, close } = await visit(await studio.clip({ ...CLIP, windows: CLIP.lines.map(() => ({ src: "/api/" + still, stillImage: true })) }));
  try {
    await page.click('.tr-card[data-card-id="picture-0"]');
    await page.waitForSelector("[data-movement-tab]");
    await page.click("[data-movement-tab]");
    await land(page);
    assert.equal(await page.$eval('[data-path-choice="in"]', button => button.getAttribute("aria-pressed")), "true");
  } finally { await close(); }
});

for (const size of [COMPUTER, PHONE, [360, 640] as const]) {
  check("Round two controls at " + size.join("x"), async () => {
    const clip = await studio.clip({ ...CLIP, windows: CLIP.lines.map(() => ({ src: "/api/" + still, stillImage: true })),
      draft: { headlineHook: { enabled: true, headline: "แมวครองบ้าน", durationMs: 4000, timeChosen: true } } });
    const { page, close } = await visit(clip, { size });
    const { phone, find, seek, keys, closeTool } = hands(page);
    const shot = async (name: string) => {
      if (process.env.CLIP_SHOTS) await page.screenshot({ path: `${process.env.CLIP_SHOTS}/${size[0]}-${name}.png` });
    };
    const cmd = (name: string) => `[data-${phone ? "phone" : "te"}-command="${name}"]`;
    const tab = (name: string) => `[data-${phone ? "phone" : "te"}-tab="${name}"]`;
    const span = () => page.evaluate(() => {
      const card = window.model.rows.headline.cards[0];
      return [card.startMs, card.endMs];
    });
    const count = () => page.evaluate(() => window.model.picture.windows.length);
    const level = () => page.evaluate(() => window.model.music.voiceVolume!.value);
    const client = await page.createCDPSession();
    if (phone) await client.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    async function press(selector: string, dx = 0) {
      const node = await find(selector);
      if (!selector.startsWith(".tr-")) await node.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
      await land(page);
      const box = (await node.boundingBox())!;
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      assert.ok(x > 0 && y > 0 && x < size[0] && y < size[1], selector + " in view " + JSON.stringify(box));
      if (phone) {
        const touch = await page.touchscreen.touchStart(x, y);
        if (dx) for (let i = 1; i <= 5; i++) await touch.move(x + dx * i / 5, y);
        await touch.end();
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        if (dx) await page.mouse.move(x + dx, y, { steps: 5 });
        await page.mouse.up();
      }
      await land(page);
    }
    const undo = () => press('[aria-label="ย้อนกลับ"]');
    try {
      await press('.tr-card[data-card-id="picture-0"]');
      await seek(1500);
      const commands = phone ? ".te-ph-cmd-row .te-ph-cmd-btn" : ".te-b1 .te-cmd, .te-play";
      for (const width of phone ? [size[0]] : [1280, 1366, 1440]) {
        if (!phone) {
          await page.setViewport({ width, height: size[1] });
          await land(page);
        }
        const boxes = await page.$$eval(commands, (items) => items.map((item) => {
          const { left, top, right, width, height } = item.getBoundingClientRect();
          return { left, top, right, width, height };
        }));
        for (const [i, box] of boxes.entries()) {
          const min = phone ? 44 : 40;
          assert.ok(box.width >= min && box.height >= min && box.right <= width, "picture commands fit");
          if (i) assert.ok(box.left >= boxes[i - 1].right && Math.abs(box.top - boxes[0].top) <= 3, "one row without overlap at " + width);
        }
      }
      await shot("picture");
      await seek(200);
      await press(cmd("picture-split"));
      assert.match(await said(page) ?? "", /ขอบภาพ/);
      await seek(1500);
      await press(cmd("picture-split"));
      assert.equal(await count(), 7);
      await undo();
      assert.equal(await count(), 6);
      await press('.tr-card[data-card-id="picture-0"]');
      await seek(1500);
      await press(cmd("picture-split"));
      await seek(16000);
      await press('.tr-card[data-card-id="picture-5"]');
      await press(cmd("picture-delete"));
      assert.equal(await count(), 6);
      await undo();
      assert.equal(await count(), 7);
      await press('.tr-card[data-card-id="picture-5"]');
      await press(cmd("picture-delete"));
      await saved(page);

      for (const [i, path] of paths.entries()) {
        const card = await page.evaluate((index) => window.model.rows.pictures.cards[index], i);
        const middle = (card.startMs + card.endMs) / 2;
        await seek(middle);
        await press(`.tr-card[data-card-id="${card.id}"]`);
        await seek(middle);
        if (phone) await press(tab("picture"));
        await press("[data-movement-tab]");
        const option = `[data-path-choice="${path}"]`;
        assert.equal(await page.$$eval("[data-path-choice]", (buttons) => buttons.length), 6);
        if (!phone && i === 1) await keys(option, "Enter");
        else await press(option);
        await until(page, (value) => document.querySelector<HTMLElement>("[data-movement]")?.dataset.movement === value, path);
        if (i === 2) {
          await shot("movement");
          if (!phone) {
            for (const [width, height] of [[1280, 720], [1920, 1080], COMPUTER]) {
              await page.setViewport({ width, height });
              await land(page);
              const visible = await page.$$eval(".te-movements .te-art", (items) => items.every((item) => {
                const art = item.getBoundingClientRect();
                const panel = item.closest(".te-pn")!.getBoundingClientRect();
                return art.width >= 60 && art.height >= 105 && art.bottom <= panel.bottom + 1 && art.right <= panel.right + 1;
              }));
              assert.ok(visible, "movement samples fit at " + width);
            }
          }
        }
        await closeTool();
        if (!i) {
          await undo();
          assert.equal(await page.evaluate(() => window.model.picture.movement?.value ?? null), null);
          if (phone) await press(tab("picture"));
          if (!await page.$(option)) await press("[data-movement-tab]");
          await press(option);
          await closeTool();
        }
      }
      await saved(page);
      await seek(2000);
      if (phone) await press(".te-ph-rows-btn");
      await press(title);
      await shot("headline");
      const initial = await span();
      for (const [selector, dx] of [[edge("start"), 38], [edge("end"), -38], [title, 46]] as const) {
        if (phone) await seek(selector === edge("start") ? 1100 : selector === edge("end") ? 2900 : 2000);
        await press(selector, dx);
        assert.notDeepEqual(await span(), initial, selector);
        await undo();
        assert.deepEqual(await span(), initial, selector + " one step");
        await keys(selector, dx > 0 ? "ArrowRight" : "ArrowLeft");
        assert.notDeepEqual(await span(), initial, selector + " by key");
        await undo();
      }
      if (phone) {
        await press('[data-phone-command="card-move"]');
        assert.deepEqual(await span(), initial, "opening move mode must not nudge the headline");
        await press('[data-phone-move-nudge="100"]');
        assert.equal((await span())[0], 100);
        await press("[data-phone-move-done]");
        await undo();
      }
      await seek(7000);
      await press(cmd("headline-here"));
      assert.deepEqual(await span(), [7000, 11000]);
      await press(voice);
      assert.equal(await level(), 0);
      await undo();
      assert.equal(await level(), 1);
      await press('.tr-card[data-row="voice"]');
      if (!phone) await press(tab("music"));
      assert.match(await page.$eval(cmd("voice-muted"), (el) => el.textContent ?? ""), /ปิดเสียงพูด/);
      await shot("voice");
      await press(cmd("voice-muted"));
      assert.equal(await level(), 0);
      await press(cmd("voice-muted"));
      assert.equal(await level(), 1);
      if (phone) await press(".te-ph-rows-actions .te-ph-done");
      else await press(title);
      await press(tab("headline"));
      if (phone) await press('[data-te-control="head-phone-tab-1"]');
      const whole = '[data-te-control="head-time-long"]';
      await press(whole);
      assert.deepEqual(await span(), [0, 18000]);
      await shot("whole");
      if (!phone) {
        await press(cmd("headline-here"));
        assert.match(await said(page) ?? "", /ทั้งคลิป/);
        assert.deepEqual(await span(), [0, 18000]);
      }
      await press(whole);
      assert.deepEqual(await span(), [7000, 11000]);
      await closeTool();
      await press(tab("music"));
      assert.ok(await page.$eval(slider, (el) =>
        el.getBoundingClientRect().width > document.querySelector(".te-songs")!.getBoundingClientRect().width * .9),
      "without music the voice slider has the whole width");
      await press(slider, -40);
      assert.ok(await level() < 1);
      await undo();
      assert.equal(await level(), 1);
      await keys(slider, "Home");
      assert.equal(await level(), 0);
      await keys(slider, "End");
      assert.equal(await level(), 2);
      await press(".te-voice button");
      assert.equal(await level(), 1);
      await keys(slider, "Home", ...Array<"ArrowRight">(50).fill("ArrowRight"));
      assert.equal(await level(), .5);
      await shot("music");
      await saved(page);
      await closeTool();
      if (phone) await press(".te-ph-rows-btn");
      await press(voice);
      assert.equal(await level(), 0);
      await press(voice);
      assert.equal(await level(), .5, "unmuting recalls the last audible level");
      if (phone) await press(".te-ph-rows-actions .te-ph-done");
      await saved(page);
      await press(phone ? ".te-ph-go" : ".te-go");
      await press("เริ่มส่งออก");
      await until(page, () => window.clip.latestFile?.state === "ready");
      await saved(page);
      const burn = clip.burns().at(-1) as { headlineHook: { startMs: number }; audioMix: { voiceVolume: number } };
      assert.equal(burn.headlineHook.startMs, 7000);
      assert.equal(burn.audioMix.voiceVolume, .5);
      assert.deepEqual((await clip.windowsInClip()).map((item) => item.movement), paths);
    } catch (error) {
      await shot("error");
      throw error;
    } finally { await close(); }
  });
}

check("An uploaded film has no picture movement or separate voice", async () => {
  const clip = await studio.clip({ ...CLIP, uploaded: true, draft: { mode: "upload" } });
  const { page, close } = await visit(clip);
  const now = hands(page);
  await now.tool("picture");
  assert.equal(await now.there("[data-movement-tab]"), false);
  await now.tool("music");
  await now.keys(slider, "ArrowLeft");
  assert.match(await said(page) ?? "", /ปรับแยกไม่ได้/);
  assert.equal(await page.$eval(voice, (el) => el.getAttribute("aria-disabled")), "true");
  await close();
});
await harness.finish();
