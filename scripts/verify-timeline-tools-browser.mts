/** node --conditions=react-server --import tsx scripts/verify-timeline-tools-browser.mts */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { land, shoot, type Answer, type Answerer } from "./clip-browser-harness.mts";
import { measureTimeline, openTimelineHarness, TIMELINE_SIZES, type OpenTimeline } from "./timeline-browser-harness.mts";

const folder = "./src/app/(dashboard)/video-editor/_v2/timeline/panels";
const harness = await openTimelineHarness({ parts: `
  import { PicturePanel } from "${folder}/PicturePanel";
  import { LogoPanel } from "${folder}/LogoPanel";
  import { MusicPanel } from "${folder}/MusicPanel";
  // The samples leave the two retry callbacks null. Supply them only for the
  // retry cases, and record each one through the sample's own call log.
  function LogoWithRetry({ model, phone }) {
    const { logo } = model;
    if (!logo.file.unsaved && logo.right.state !== "resolving") return <LogoPanel model={model} phone={phone} />;
    const given = { ...logo, right: { ...logo.right, retry: () => model.say("retry-right") },
      retrySave: () => model.say("retry-save") };
    return <LogoPanel model={{ ...model, logo: given }} phone={phone} />;
  }
  const parts = { PanelRail: ({ children }) => <div style={{ height: "100%", maxWidth: 540, marginLeft: "auto", marginRight: 24, overflow: "hidden auto" }}>{children}</div>, panels: { picture: PicturePanel, logo: LogoWithRetry, music: MusicPanel } };
` });

const thumbs = ["coffee-comic", "doodle", "rainy-chat", "tips", "news", "unboxing", "first-100k"];
const candidates = Array.from({ length: 11 }, (_, i) => ({
  title: "ตัวเลือก " + (i + 1), id: "item-" + i, provider: "pexels", duration: 7,
  thumb: "/create/" + thumbs[i % thumbs.length] + "/small.jpg", videoUrl: "/create/coffee-comic/small.mp4",
}));
const library = {
  tracks: ["แสงแรก", "ออกเดินทาง", "พักกลางวัน", "ใต้ต้นไม้"].map((title, i) => ({
    title, filename: i === 0 ? "sample.mp3" : i + ".mp3", mood: ["calm", "upbeat", "lounge", "eerie"][i],
  })),
  userTracks: [{ title: "เพลงที่อัดเอง", filename: "mine.mp3" }],
};
const ai = { src: "/create/tips/small.jpg", imageJobId: "image-job", balanceAfter: 12 };
const stock = { src: "/create/coffee-comic/small.mp4", clipDuration: 5.75 };
const upload = { src: "/create/unboxing/big.jpg", stillImage: true, clipDuration: 0 };
const answer: Answerer = ({ path, body }) => {
  if (path === "/api/music") return { body: library };
  if (path === "/api/music/upload") return { body: { track: { title: "เพลงใหม่", filename: "new.mp3" } } };
  if (path.endsWith("/search")) {
    const { keyword } = body as { keyword: string };
    if (keyword === "ว่าง") return { body: { candidates: [] } };
    if (keyword === "ถี่") return { status: 429, body: { error: "managed_stock_rate_limited" } };
    return { body: { candidates } };
  }
  if (path.endsWith("/select")) return { body: stock };
  if (path.endsWith("/upload")) return { body: upload };
  if (path.endsWith("/generate")) return { body: ai };
  return null;
};

const sizes = TIMELINE_SIZES.filter(([width]) => width !== 768 && width !== 1180);
const label = (name: string) => `[aria-label="${name}"]`;
const byText = (text: string) => `::-p-xpath(//button[normalize-space(.)="${text}"])`;
const press = async (page: Page, selector: string, key = false) => {
  const node = await page.waitForSelector(selector, { visible: true, timeout: 2200 });
  assert.ok(node, selector);
  if (key) { await node.focus(); await page.keyboard.press("Enter"); }
  else await node.click();
  await land(page);
};
const last = async (h: OpenTimeline, path: string, ...values: unknown[]) =>
  assert.deepEqual((await h.calls(path)).at(-1), [path, ...values]);
/** Waits: the words can hang on an answer that comes after the press has been drawn. */
const text = async (page: Page, words: string) => {
  await page.waitForFunction((words) => document.body.innerText.includes(words), { timeout: 2200 }, words)
    .catch(() => assert.fail(words));
};

for (const size of sizes) {
  for (const [panel, sample] of [["picture", "chosenPicture"], ["logo", "withLogo"], ["music", "chosenMusic"]] as const) {
    harness.check(`${panel} layout ${size[0]}`, async () => {
      const h = await harness.open(sample, { size, answer });
      const { page } = h;
      await land(page);
      await shoot(page, panel);
      assert.deepEqual(await measureTimeline(page), {});
      await press(page, ".te-more-by", true);
      assert.deepEqual(await measureTimeline(page), {});
      await h.close();
    });
  }
}

async function replaceText(page: Page, selector: string, value: string) {
  await page.focus(selector);
  await page.$eval(selector, (el) => (el as HTMLInputElement | HTMLTextAreaElement).select());
  await page.keyboard.sendCharacter(value);
}
async function range(page: Page, name: string, key: "Home" | "End" | "ArrowRight") {
  await page.focus(label(name));
  await page.keyboard.press(key);
  await land(page);
}
async function sendFile(page: Page, name: string, size = 20) {
  await page.$eval("input[type=file]", (input, name, size) => {
    const files = new DataTransfer();
    files.items.add(new File([new Uint8Array(size)], name));
    (input as HTMLInputElement).files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, name, size);
  await land(page);
}
const said = async (h: OpenTimeline, words: string) => last(h, "say", words);
const row = (name: string) => `[role=group][aria-label="${name}"]`;
const turn = (name: string) => `::-p-xpath(//button[@role="switch" and normalize-space(.)="${name}"])`;
const ask = (h: OpenTimeline) => h.requests.filter(({ path }) => path.endsWith("/generate"));
const mockSound = async (page: Page) => page.evaluate(() => {
  class AudioStub {
    onpause: (() => void) | null = null;
    constructor(readonly src: string) {}
    async play() {
      if (document.body.dataset.playing) throw new Error("two songs at once");
      document.body.dataset.playing = this.src;
    }
    pause() {
      if (document.body.dataset.playing !== this.src) return;
      document.body.dataset.playing = "";
      this.onpause?.();
    }
  }
  Object.defineProperty(window, "Audio", { value: AudioStub });
});

for (const size of sizes) {
  harness.check(`picture choices and settings ${size[0]}`, async () => {
    const h = await harness.open("chosenPicture", { size, answer });
    const { page } = h;
    const original = (await h.now()).model.picture.chosen!.window;
    const index = original.index;
    await h.change({ desk: { wish: { tab: "picture", part: "choices", turn: 1 } } });
    await last(h, "panel.done");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "ค้นหาภาพ");
    await replaceText(page, label("ค้นหาภาพ"), "กาแฟ");
    await page.keyboard.press("Enter");
    await land(page);
    const { brollRegionPreference, stockMood } = (await h.now()).model.picture.request;
    assert.deepEqual(h.requests.filter((r) => r.path.endsWith("/search")).at(-1)?.body,
      { keyword: "กาแฟ", brollRegionPreference, ...(stockMood && { stockMood }) });
    await press(page, label("ตัวเลือก 1"));
    await last(h, "picture.choose", { id: index, index }, { kind: "stock", ...stock, keyword: "กาแฟ" });
    assert.deepEqual(h.requests.find((r) => r.path.endsWith("/select"))?.body,
      { keyword: "กาแฟ", provider: "pexels", videoUrl: candidates[0].videoUrl });
    const after = (await h.now()).model;
    assert.equal(after.picture.chosen?.window.picture?.src, stock.src);
    assert.equal(after.rows.pictures.cards.find((one) => one.windowIndex === index)?.strip?.src, stock.src);
    await press(page, byText("ภาพเดิม"), true);
    await last(h, "picture.choose", index, { kind: "original" });
    await sendFile(page, "photo.jpg");
    await last(h, "picture.choose", { id: index, index }, { kind: "upload", ...upload, clipDuration: (original.endMs - original.startMs) / 1000 });
    assert.match(String(h.requests.find(({ path }) => path.endsWith("/upload"))?.body), /photo.jpg/);
    await press(page, byText("ใช้ซ้ำจากคลิปนี้"));
    const first = (await h.now()).model.picture.reuse.list[0];
    await press(page, "[data-reuse]", true);
    await last(h, "picture.reuse.use", index, first.src);
    await press(page, label("สั้นลง"));
    await last(h, "chosen.commands.picture-shorter.run");
    await press(page, label("ยาวขึ้น"), true);
    await last(h, "chosen.commands.picture-longer.run");
    assert.equal((await h.now()).model.picture.chosen?.window.endMs, original.endMs);
    const pointed = (await h.calls("commandPreview.point")).filter(([, id]) => id);
    assert.equal(!!pointed.length, size[0] >= 1024);
    await press(page, ".te-more-by");
    await press(page, turn("แสดงภาพนี้"), true);
    await last(h, "picture.change", [{ windowIndex: index, change: { enabled: false } }]);
    await press(page, turn("แสดงภาพนี้"));
    await last(h, "picture.change", [{ windowIndex: index, change: { enabled: true } }]);
    for (const [name, fit] of [["เห็นทั้งภาพ", "contain"], ["เต็มจอ", "cover"]]) {
      await press(page, byText(name));
      await last(h, "picture.change", [{ windowIndex: index, change: { fit } }]);
    }
    for (const [i, mode] of ["default", "dissolve", "cut"].entries()) {
      await press(page, row("จบภาพนี้") + " button:nth-child(" + (i + 1) + ")", i === 1);
      await last(h, "picture.setTransition", index, mode);
      if (i) {
        await press(page, row("ค่าเริ่มต้นทั้งคลิป") + " button:nth-child(" + i + ")");
        await last(h, "picture.transitionDefault.set", mode);
      }
    }
    await range(page, "ค้างภาพท้ายคลิป", "End");
    await last(h, "picture.setTailHoldMs", 3000);
    await range(page, "ค้างภาพท้ายคลิป", "Home");
    await last(h, "picture.setTailHoldMs", 0);
    await press(page, byText("จากคลัง"));
    await press(page, byText("ภาพ 3"));
    await press(page, byText("ภาพ 4"), true);
    await press(page, byText("ใช้กับภาพที่เลือก"));
    const targets = after.picture.windows.slice(2, 4);
    await last(h, "picture.change", targets.map((slot) => ({ windowIndex: slot.index, change: {
      src: first.src, enabled: true, stillImage: true, keyword: first.keyword, clipDuration: (slot.endMs - slot.startMs) / 1000,
    } })));
    await press(page, byText("ภาพ 6"));
    await press(page, byText("สลับภาพ"));
    const next = (await h.now()).model.picture.windows;
    assert.equal(next[5].picture?.src, first.src);
    assert.equal(next[1].picture?.src, after.picture.windows[5].picture?.src);
    assert.equal(next[1].edit?.clipDuration, 6.9);
    await h.close();
  });

  harness.check(`logo file, rights, saved looks, placement and levels ${size[0]}`, async () => {
    const h = await harness.open("savedLooks", { size, answer, desk: { tab: "logo", toolOpen: true } });
    const { page } = h;
    await sendFile(page, "brand.png");
    await last(h, "logo.file.upload", "brand.png");
    await press(page, byText("เฉพาะคลิปนี้"));
    assert.equal((await h.calls("logo.saveAsDefault")).length, 0);
    await sendFile(page, "brand.png");
    await press(page, byText("ตั้งเป็นโลโก้หลัก"), true);
    await last(h, "logo.saveAsDefault");
    for (const [i, position] of ["top-left", "top-right", "bottom-left", "bottom-right"].entries()) {
      await press(page, ".te-corners button:nth-child(" + (i + 1) + ")", i % 2 === 0);
      await last(h, "logo.set", { position });
    }
    await range(page, "ขนาด", "Home");
    await last(h, "logo.set", { sizePct: 8 });
    await range(page, "ขนาด", "End");
    await last(h, "logo.set", { sizePct: 35 });
    await press(page, byText("ไฟล์ของฉัน"), true);
    await last(h, "logo.set", { enabled: false });
    await press(page, byText("ไฟล์ของฉัน"));
    await last(h, "logo.set", { enabled: true });
    await press(page, turn("แสดงโลโก้"));
    await last(h, "logo.shown.set", false);
    await press(page, turn("แสดงโลโก้"), true);
    await last(h, "logo.shown.set", true);
    await press(page, ".te-more-by");
    for (const [i, position] of ["top-center", "middle-left", "center", "middle-right", "bottom-center"].entries()) {
      await press(page, ".te-options button:nth-child(" + (i + 1) + ")", i % 2 === 1);
      await last(h, "logo.set", { position });
    }
    await range(page, "ความทึบ", "Home");
    await last(h, "logo.set", { opacity: .2 });
    await range(page, "ความทึบ", "End");
    await last(h, "logo.set", { opacity: 1 });
    await replaceText(page, label("ชื่อชุดโลโก้"), "  ร้านของฉัน  ");
    await page.keyboard.press("Enter");
    await land(page);
    await last(h, "logo.saved.save.run", "ร้านของฉัน");
    const look = (await h.now()).model.logo.saved.list[0];
    await press(page, byText(look.name));
    await last(h, "logo.saved.use", look);
    await press(page, label("ลบ " + look.name));
    await press(page, byText("ยกเลิก"));
    assert.equal((await h.calls("logo.saved.remove")).length, 0);
    await press(page, label("ลบ " + look.name));
    await press(page, byText("ยืนยันลบ"), true);
    await last(h, "logo.saved.remove", look);
    const previous = (await h.now()).model.logo.value;
    await press(page, byText("ไม่ใส่"));
    await last(h, "logo.set", null);
    await h.change({ desk: { tab: "music" } });
    await h.change({ desk: { tab: "logo" } });
    await press(page, byText("ไฟล์ของฉัน"), true);
    await last(h, "logo.set", { ...previous, enabled: true });
    await h.close();
  });

  harness.check(`music library, listening and switches ${size[0]}`, async () => {
    const h = await harness.open("chosenMusic", { size, answer });
    const { page } = h;
    await mockSound(page);
    await h.change({ desk: { playing: true, wish: { tab: "music", part: "songs", turn: 1 } } });
    await last(h, "panel.done");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "ไม่ใส่เพลง");
    if (size[0] < 1024) {
      // The real library: many begin alike, so on a phone the whole name must be read.
      const cut = await page.$eval(".te-pick-song b", (name) => {
        const was = name.textContent;
        const cut = ["Pop-Funk-Happy-Groovy", "Pop-Corporate-Happy", "Jazz-Ambient-Cinematic-Dramatic", "Lofi-RnB-Laid Back-Peaceful-Jazz"].filter((title) => {
          name.textContent = title;
          return name.scrollHeight > name.clientHeight + 1;
        });
        name.textContent = was;
        return cut;
      });
      assert.deepEqual(cut, [], "song names that are cut");
    }
    const playing = () => page.evaluate(() => document.body.dataset.playing);
    await press(page, label("ลองฟัง แสงแรก"));
    await last(h, "transport.pause");
    assert.ok((await playing())?.endsWith("/api/music/sample.mp3"));
    await press(page, label("ลองฟัง ออกเดินทาง"), true);
    assert.ok((await playing())?.endsWith("/api/music/1.mp3"));
    await h.change({ desk: { playing: true } });
    assert.equal(await playing(), "");
    await press(page, label("ลองฟัง เพลงที่อัดเอง"));
    await press(page, label("หยุดฟัง เพลงที่อัดเอง"), true);
    assert.equal(await playing(), "");
    await press(page, label("ออกเดินทาง"));
    await last(h, "music.set", { track: "/music/1.mp3" });
    await range(page, "ความดังเพลง", "End");
    await last(h, "music.set", { volume: 1 });
    await range(page, "ความดังเพลง", "Home");
    await last(h, "music.set", { volume: 0 });
    await press(page, ".te-more-by", true);
    await press(page, turn("เบาเพลงตอนพูด"));
    await last(h, "music.set", { ducking: false });
    const before = (await h.now()).model.music.sceneSound.on;
    await press(page, turn("เสียงเปลี่ยนฉาก"), true);
    await last(h, "music.sceneSound.set", !before);
    await press(page, label("เพลงที่อัดเอง"), true);
    await last(h, "music.set", { track: "/api/music/mine.mp3" });
    await sendFile(page, "my-song.wav");
    await last(h, "music.set", { track: "/api/music/new.mp3" });
    await press(page, byText("ไม่ใส่เพลง"));
    await last(h, "music.set", { track: null });
    assert.equal((await h.now()).model.music.isOn, false);
    await press(page, byText("กลับไปใช้เพลงแรก"));
    await last(h, "music.backToFirst.run");
    assert.equal((await h.now()).model.music.isFirst, true);
    await h.close();
  });
}

const blocked = (reason: string) => ({ available: false, reason });
const trialUsed = "ใช้สิทธิ์ทดลอง Hero AI Image ครบ 8 ภาพแล้ว อัปเกรดเพื่อสร้างต่อหรือเปลี่ยนไปใช้ Stock ฟรี";

for (const size of sizes) {
  harness.check(`AI price, question, prompt, style, trial and recovery ${size[0]}`, async () => {
    let first = true;
    const h = await harness.open("chosenPicture", {
      size, netErrors: true, model: { picture: { ai: { price: 7, balance: 19 } } },
      answer: (r) => {
        if (first && r.path.endsWith("/generate")) { first = false; return { status: 502, body: null }; }
        return answer(r);
      },
    });
    const { page } = h;
    const { window: slot } = (await h.now()).model.picture.chosen!;
    await press(page, ".te-more-by");
    await replaceText(page, "textarea", " ลานดอกไม้ ");
    await page.select(".te-more-in > label select", "expert-clarity");
    await press(page, label("ภาพ AI"));
    await press(page, byText("สร้าง 7 เครดิต"), true);
    await text(page, "สร้างภาพใหม่ใช้ 7 เครดิต");
    await page.keyboard.press("Escape");
    await land(page);
    assert.equal(ask(h).length, 0);
    await press(page, byText("สร้าง 7 เครดิต"));
    await press(page, byText("สร้างเลย"), true);
    await text(page, "เชื่อมต่อไม่สำเร็จ");
    await press(page, byText("ใส่ภาพนี้"));
    const { requestId } = ask(h)[0].body as { requestId: string };
    assert.ok(requestId);
    assert.deepEqual(ask(h)[0].body, {
      requestId, videoJobId: (await h.now()).model.picture.request.videoJobId, sceneIndex: slot.index,
      prompt: "ลานดอกไม้", treatment: "expert-clarity", durationSec: (slot.endMs - slot.startMs) / 1000,
    });
    assert.equal(ask(h).length, 2);
    assert.equal((ask(h)[1].body as { requestId: string }).requestId, requestId);
    await last(h, "picture.setAiLeft", { balance: 12, allowanceLeft: null });
    const order = (await h.calls("picture.choose")).at(-1)?.[3] as { requestId: string; home: { startMs: number; endMs: number } };
    assert.equal(order.requestId, requestId);
    assert.deepEqual([order.home.startMs, order.home.endMs], [slot.startMs, slot.endMs]);
    await last(h, "picture.choose", { id: slot.index, index: slot.index }, { kind: "ai", src: ai.src, imageJobId: ai.imageJobId, clipDuration: (slot.endMs - slot.startMs) / 1000 }, order);
    await press(page, label("กลับไปคลังภาพ"));
    await h.change({ model: { picture: { ai: { allowanceLeft: 2 } } } });
    await press(page, label("ภาพ AI"), true);
    await press(page, byText("สร้าง สิทธิ์ทดลอง 1 ภาพ"));
    await text(page, "ใช้ภาพ AI 1 ภาพ จากที่เหลือ 2 ภาพ");
    await press(page, byText("ไม่ใช้"));
    assert.equal(ask(h).length, 2);
    await press(page, byText("สร้าง สิทธิ์ทดลอง 1 ภาพ"));
    await press(page, byText("สร้างเลย"));
    assert.equal(ask(h).length, 3);
    assert.notEqual((ask(h)[2].body as { requestId: string }).requestId, requestId);
    await h.close();
  });

  harness.check(`motion wish, all six fields, mascot and whole clip ${size[0]}`, async () => {
    const h = await harness.open("chosenPicture", {
      size, answer, desk: { wish: { tab: "picture", part: "motion", themeId: "cue-step-board", turn: 2 } },
    });
    const { page } = h;
    await last(h, "panel.done");
    assert.ok(await page.evaluate(() => document.activeElement?.matches(".te-motion select")));
    assert.equal(await page.$eval(".te-motion select", (el) => (el as HTMLSelectElement).value), "cue-step-board");
    await page.select(".te-motion select", "doodle-explainer");
    await press(page, byText("แว่นตา"));
    await press(page, ".te-scene-grid button", true);
    assert.ok(await page.evaluate(() => document.activeElement?.matches(".te-scene-grid button")));
    const chosen = (await h.now()).model.picture.chosen!;
    assert.equal(chosen.window.edit?.kind, "motion");
    assert.equal(chosen.window.edit?.motionTemplate?.themeId, "doodle-explainer");
    const fields = { headerText: "หน้าร้าน", badgeText: "วันนี้", title: "เริ่มงาน", subtitle: "วันแรก", leftText: "เช้า", rightText: "เย็น" };
    for (const [i, value] of Object.values(fields).entries()) await replaceText(page, `.te-copy label:nth-child(${i + 1}) input`, value);
    await press(page, ".te-motion > button");
    const scene = (await h.now()).model.picture.chosen!.window.edit?.motionTemplate;
    assert.equal(scene?.mascot, "stickman-glasses");
    for (const key of Object.keys(fields) as (keyof typeof fields)[]) assert.equal(scene?.[key], fields[key], key);
    await press(page, byText("จัดฉากนี้ให้"));
    const one = (await h.calls("picture.change")).at(-1)?.[1] as { windowIndex: number }[];
    assert.deepEqual(one.map((item) => item.windowIndex), [chosen.window.index]);
    await press(page, byText("จัดฉากทั้งคลิป"), true);
    const all = (await h.calls("picture.change")).at(-1)?.[1] as { windowIndex: number }[];
    assert.deepEqual(all.map((item) => item.windowIndex), (await h.now()).model.picture.windows.map((slot) => slot.index));
    await h.close();
  });
}

for (const size of sizes) {
  harness.check(`picture limits, messages, plans, empty results, rate limits ${size[0]}`, async () => {
    const h = await harness.open("chosenPicture", { size, netErrors: true, answer: (r) => {
      if (r.path.endsWith("/select")) return { status: 429, body: { error: "rate_limited" } };
      if (r.path.endsWith("/generate")) return { status: 402, body: { error: "insufficient_credits", need: 8, balance: 3 } };
      return answer(r);
    } });
    const { page } = h;
    await press(page, label("ตัวเลือก 2"));
    await text(page, "เปลี่ยนภาพครบจำนวนของชั่วโมงนี้แล้ว รอสักครู่แล้วลองใหม่");
    for (const [query, result] of [["ว่าง", "ไม่เจอภาพที่ตรง ลองคำอื่น"], ["ถี่", "ค้นถี่ไปนิด รอสักครู่แล้วลองใหม่"]]) {
      await replaceText(page, label("ค้นหาภาพ"), query);
      await press(page, label("ค้นหา"));
      await text(page, result);
    }
    await press(page, byText("ตั้งค่าคลังภาพ"));
    await last(h, "links.go", "/settings?tab=api-keys");
    await sendFile(page, "huge.png", 21 * 1024 * 1024);
    await text(page, "รูปไม่เกิน 20 MB วิดีโอไม่เกิน 200 MB");
    await sendFile(page, "wrong.txt");
    await text(page, "รองรับเฉพาะรูป");
    await h.change({ model: { picture: { ownFile: blocked("แพ็กเกจนี้ใช้ไฟล์ของตัวเองไม่ได้") } } });
    await press(page, label("ใช้ไฟล์ของฉัน"), true);
    await text(page, "ใช้ไฟล์ของตัวเองได้ในแผน Pro");
    await press(page, byText("ดูแพ็กเกจ"));
    await last(h, "links.go", "/pricing");
    assert.ok(!h.requests.some((r) => r.path.endsWith("/upload")));
    await h.change({ model: { picture: { ai: { price: 8, balance: 10 } } } });
    await press(page, label("ภาพ AI"));
    await press(page, byText("สร้าง 8 เครดิต"));
    await press(page, byText("สร้างเลย"));
    await text(page, "เครดิตไม่พอ ต้องใช้ 8 เหลือ 3");
    await h.change({ model: { picture: { ai: { balance: 2 } } } });
    await press(page, byText("สร้าง 8 เครดิต"), true);
    await said(h, "เครดิตไม่พอ ต้องใช้ 8 เหลือ 2");
    await h.change({ model: { picture: { ai: { allowanceLeft: 0 } } } });
    await text(page, trialUsed);
    await press(page, byText("สร้าง สิทธิ์ทดลอง 1 ภาพ"));
    await said(h, trialUsed);
    await press(page, label("กลับไปคลังภาพ"));
    await h.change({ model: { picture: { ai: null, aiReason: "คลิปนี้สร้างภาพด้วย AI ไม่ได้" } } });
    await press(page, label("ภาพ AI"));
    await said(h, "คลิปนี้สร้างภาพด้วย AI ไม่ได้");
    assert.equal(ask(h).length, 1);
    await h.close();
  });

  harness.check(`reuse lists places once, is absent when empty, and is still possible during a job ${size[0]}`, async () => {
    const twice = await harness.open("pictureUsedTwice", { answer, size });
    await press(twice.page, byText("ใช้ซ้ำจากคลิปนี้"));
    await text(twice.page, "ภาพ 2, 5");
    await text(twice.page, "เคยใช้");
    assert.equal((await twice.page.$$("[data-reuse]")).length, (await twice.now()).model.picture.reuse.list.length);
    await twice.close();
    const empty = await harness.open("picturesNotReusable", { answer, size });
    assert.equal(await empty.page.$(byText("ใช้ซ้ำจากคลิปนี้")), null);
    assert.equal(await empty.page.$(byText("การขยับ")), null);
    await empty.close();
    const h = await harness.open("puttingPicturesIn", { answer, size });
    const { page } = h;
    await press(page, ".te-more-by", true);
    for (const selector of [label("สั้นลง"), label("ยาวขึ้น"), byText("เห็นทั้งภาพ"), turn("แสดงภาพนี้"), row("จบภาพนี้") + " button", row("ค่าเริ่มต้นทั้งคลิป") + " button"]) {
      await press(page, selector);
      await said(h, "กำลังใส่ภาพใหม่ รอสักครู่");
    }
    assert.equal((await h.calls("picture.change")).length, 0);
    await press(page, byText("ใช้ซ้ำจากคลิปนี้"));
    await press(page, "[data-reuse]");
    const chosen = (await h.now()).model.picture.chosen!;
    await last(h, "picture.reuse.use", chosen.window.index, chosen.window.picture?.src);
    await press(page, byText("จากคลัง"));
    await press(page, label("ตัวเลือก 3"));
    assert.equal((await h.now()).model.picture.chosen?.window.picture?.src, stock.src);
    await h.close();
  });

  harness.check(`picture rights, no selection, hourly cap and length limits ${size[0]}`, async () => {
    const no = await harness.open("picturesFixed", { answer, size });
    await text(no.page, "คลิปนี้เปลี่ยนภาพไม่ได้");
    assert.equal(no.requests.length, 0);
    await no.close();
    const h = await harness.open("normal", { size, desk: { tab: "picture", toolOpen: true }, answer });
    await text(h.page, "เลือกภาพที่จะแก้");
    await press(h.page, byText("ภาพ 1"), true);
    for (let i = 0; i < 9 && (await h.now()).model.picture.chosen!.shorter.available; i++) await press(h.page, label("สั้นลง"));
    await press(h.page, label("สั้นลง"));
    await said(h, "ภาพนี้สั้นสุดแล้ว");
    const slot = (await h.now()).model.picture.chosen!.window;
    assert.equal(slot.endMs - slot.startMs, 1000);
    await h.close();
    const later = await harness.open("picturesLater", { answer, size });
    const { notices, picture } = (await later.now()).model;
    assert.equal(notices.find((n) => n.id === "pictures-later")?.words,
      "ใส่ภาพใหม่ครบ 10 ครั้งในชั่วโมงนี้แล้ว ลองใหม่อีกครั้งภายหลัง ภาพที่เลือกไว้ยังอยู่");
    assert.ok(picture.chosen?.window.edit);
    await later.close();
  });

  harness.check(`logo plan, retry for the right, retry for a failed save, saved limit ${size[0]}`, async () => {
    const locked = await harness.open("noLogoRight", { answer, size });
    await text(locked.page, "ใช้โลโก้ได้ในแผน Pro");
    await press(locked.page, byText("ดูแพ็กเกจ"));
    await last(locked, "links.go", "/pricing");
    await locked.close();
    const unknown = await harness.open("logoRightNotKnown", { answer, size });
    await text(unknown.page, "กำลังตรวจสอบสิทธิ์การใช้งาน");
    assert.equal(await unknown.page.$(byText("ดูแพ็กเกจ")), null);
    await press(unknown.page, byText("ลองอีกครั้ง"));
    await said(unknown, "retry-right");
    await unknown.close();
    const h = await harness.open("withLogo", { answer, size, model: { logo: {
      file: { error: "ยังเก็บไฟล์ไม่ได้", unsaved: true }, saved: { save: blocked("บันทึกครบ 20 ชุดแล้ว") },
    } } });
    await text(h.page, "ยังเก็บไฟล์ไม่ได้");
    await press(h.page, byText("ลองอีกครั้ง"));
    await said(h, "retry-save");
    await press(h.page, ".te-more-by");
    await press(h.page, byText("บันทึกชุด"));
    await said(h, "บันทึกครบ 20 ชุดแล้ว");
    await h.close();
  });

  harness.check(`embedded song, no song, restricted upload and unavailable music ${size[0]}`, async () => {
    const h = await harness.open("musicOnlyInFilm", { size, answer });
    const { page } = h;
    await text(page, "เพลงของคลิปนี้");
    assert.equal((await h.now()).model.music.isOn, true);
    assert.equal(await page.$eval(byText("ไม่ใส่เพลง"), (node) => node.getAttribute("aria-pressed")), "false");
    await range(page, "ความดังเพลง", "End");
    await said(h, "เพลงนี้ปรับความดังไม่ได้");
    await press(page, ".te-more-by");
    await press(page, turn("เบาเพลงตอนพูด"));
    await said(h, "เพลงนี้ปรับความดังไม่ได้");
    assert.equal((await h.calls("music.set")).length, 0);
    await h.change({ model: { music: { ownFile: blocked("แพ็กเกจนี้ใช้ไฟล์ของตัวเองไม่ได้") } } });
    await press(page, byText("เพิ่มเพลง"), true);
    await said(h, "แพ็กเกจนี้ใช้ไฟล์ของตัวเองไม่ได้");
    await h.close();
    const quiet = await harness.open("noMusic", { answer, size });
    assert.equal(await quiet.page.$(label("ความดังเพลง")), null);
    await press(quiet.page, ".te-more-by");
    assert.equal(await quiet.page.$(byText("กลับไปใช้เพลงแรก")), null);
    await quiet.close();
    const locked = await harness.open("ownUpload", { answer, size, desk: { tab: "music", toolOpen: true } });
    await text(locked.page, "คลิปนี้เปลี่ยนเพลงไม่ได้");
    await press(locked.page, byText("ไม่ใส่เพลง"));
    await said(locked, "คลิปนี้เปลี่ยนเพลงไม่ได้");
    await locked.close();
  });


}

harness.check("one slider drag, then one cancelled by Esc", async () => {
  const h = await harness.open("withLogo", { answer });
  const { page } = h;
  const control = await page.$(label("ขนาด"));
  assert.ok(control);
  await control.scrollIntoView();
  const box = await control.boundingBox();
  assert.ok(box);
  const move = (part: number) => page.mouse.move(box.x + part * box.width, box.y + box.height / 2, { steps: 4 });
  await move(.2);
  await page.mouse.down();
  await move(.8);
  await page.mouse.up();
  await land(page);
  assert.equal((await h.calls("drag.start")).length, 1);
  assert.equal((await h.calls("drag.commit")).length, 1);
  const size = (await h.now()).model.logo.value?.sizePct;
  assert.ok(size && size > 18);
  await page.mouse.down();
  await move(.1);
  await page.keyboard.press("Escape");
  await move(.4);
  await page.mouse.up();
  await land(page);
  await last(h, "drag.cancel");
  assert.equal((await h.now()).model.logo.value?.sizePct, size);
  await h.close();
});

harness.check("a long library, search, long title, upload limit and no song overlap on unmount", async () => {
  const longTitle = "บันทึกเสียงของฉัน".repeat(6);
  const h = await harness.open("chosenMusic", { size: [360, 640], answer: (r) => r.path === "/api/music"
    ? { body: { ...library, tracks: [{ filename: "long.mp3", title: longTitle }, ...library.tracks] } } : answer(r) });
  await mockSound(h.page);
  await replaceText(h.page, label("ค้นหาเพลง"), "บันทึก");
  await land(h.page);
  assert.deepEqual(await measureTimeline(h.page), {});
  await press(h.page, label(longTitle), true);
  await last(h, "music.set", { track: "/music/long.mp3" });
  await sendFile(h.page, "large.mp3", 51 * 1024 * 1024);
  await said(h, "ไฟล์เพลงใหญ่เกิน 50MB");
  await press(h.page, label("ลองฟัง " + longTitle));
  await h.change({ desk: { tab: "logo" } });
  assert.equal(await h.page.evaluate(() => document.body.dataset.playing), "");
  await h.close();
});

function delayed(endpoint: string) {
  let release!: (value: Answer) => void;
  const reply = new Promise<Answer>((resolve) => { release = resolve; });
  let first = true;
  const respond: Answerer = (r) => {
    if (!first || !r.path.endsWith(endpoint)) return answer(r);
    first = false;
    return reply;
  };
  return {
    respond,
    async finish(page: Page, result: Answer) {
      const received = page.waitForResponse((r) => r.url().endsWith(endpoint), { timeout: 5000 });
      release(result);
      await (await received).buffer();
      await land(page);
    },
  };
}

const paid = { picture: { ai: { price: 7, balance: 19 } } };
const selectWindow = (h: OpenTimeline, index: number) =>
  h.change({ desk: { selection: { row: "pictures", id: "picture-" + index } } });
async function order(page: Page) {
  await press(page, label("ภาพ AI"));
  await press(page, byText("สร้าง 7 เครดิต"));
  await press(page, byText("สร้างเลย"), true);
}

for (const leave of ["remove editor", "change path"]) {
  harness.check(`AI order survives navigation by ${leave}`, async () => {
    const slow = delayed("/generate");
    const h = await harness.open("chosenPicture", { model: paid, answer: slow.respond });
    const { page } = h;
    await order(page);
    const { requestId } = ask(h)[0].body as { requestId: string };
    const before = page.url();
    if (leave === "remove editor") await page.$eval("[data-timeline-editor]", (root) => root.remove());
    else await page.evaluate(() => history.pushState(null, "", "/elsewhere"));
    await slow.finish(page, { body: ai });
    assert.equal((await h.calls("picture.choose")).length, 0);
    assert.equal((await h.calls("picture.setAiLeft")).length, 0);
    const stored = await page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith("clip-ai-picture:"))?.[1]);
    assert.equal(JSON.parse(stored).requestId, requestId);
    if (leave === "change path") {
      await page.evaluate((url) => history.replaceState(null, "", url), before);
      await selectWindow(h, 0);
      await selectWindow(h, 1);
      await press(page, byText("ภาพที่สั่งไว้รออยู่"));
      await press(page, byText("ใส่ภาพนี้"));
      assert.deepEqual(ask(h)[1].body, ask(h)[0].body);
      assert.equal((await h.calls("picture.choose")).length, 1);
    }
    await h.close();
  });
}

for (const [endpoint, words, result] of [
  ["/select", "กำลังเปลี่ยนภาพ", { ...stock, src: "/create/news/small.mp4" }],
  ["/generate", "กำลังสร้างภาพ", ai],
  ["/upload", "กำลังอัปโหลด", upload],
] as const) {
  harness.check(`window lock and final choice ${endpoint}`, async () => {
    const slow = delayed(endpoint);
    const h = await harness.open("chosenPicture", { answer: slow.respond, model: paid });
    const { page } = h;
    if (endpoint === "/select") await press(page, label("ตัวเลือก 1"));
    else if (endpoint === "/upload") await sendFile(page, "own.png");
    else await order(page);
    await selectWindow(h, 0);
    assert.equal(await page.$eval(label("ตัวเลือก 2"), (node) => node.getAttribute("aria-disabled")), "false");
    await selectWindow(h, 1);
    await text(page, words);
    assert.equal(await page.$eval(label("ตัวเลือก 2"), (node) => node.getAttribute("aria-disabled")), "true");
    await press(page, label("ตัวเลือก 2"), true);
    await said(h, words);
    assert.equal((await h.calls("picture.choose")).length, 0);
    await slow.finish(page, { body: result });
    assert.equal((await h.now()).model.picture.chosen?.window.picture?.src, result.src);
    await press(page, label("ตัวเลือก 2"));
    assert.equal((await h.now()).model.picture.chosen?.window.picture?.src, stock.src);
    assert.equal((await h.calls("picture.choose")).length, 2);
    await h.close();
  });
}

harness.check("a bulk change cannot overwrite a window that is waiting", async () => {
  const slow = delayed("/select");
  const h = await harness.open("chosenPicture", { answer: slow.respond });
  const { page } = h;
  await press(page, label("ตัวเลือก 1"));
  await selectWindow(h, 0);
  await press(page, ".te-more-by");
  await press(page, byText("ภาพ 2"));
  for (const action of ["ใช้กับภาพที่เลือก", "สลับภาพ", "จัดฉากทั้งคลิป"]) {
    await press(page, byText(action), true);
    await said(h, "กำลังเปลี่ยนภาพ");
  }
  assert.equal((await h.calls("picture.change")).length, 0);
  await slow.finish(page, { body: stock });
  await press(page, byText("จัดฉากทั้งคลิป"));
  assert.equal((await h.calls("picture.change")).length, 1);
  await h.close();
});

harness.check("window keeps an AI refusal while away", async () => {
  const slow = delayed("/generate");
  const h = await harness.open("chosenPicture", { netErrors: true, answer: slow.respond, model: paid });
  await order(h.page);
  await selectWindow(h, 0);
  await slow.finish(h.page, { status: 402, body: { error: "insufficient_credits", need: 7, balance: 2 } });
  assert.equal(await h.page.$(".te-picture [role=alert]"), null);
  await selectWindow(h, 1);
  await text(h.page, "เครดิตไม่พอ ต้องใช้ 7 เหลือ 2");
  await press(h.page, label("ตัวเลือก 2"));
  assert.equal((await h.now()).model.picture.chosen?.window.picture?.src, stock.src);
  await h.close();
});

for (const fallback of ["session", "memory"]) {
  harness.check(`AI retry when storage is blocked uses ${fallback}`, async () => {
    const slow = delayed("/generate");
    const h = await harness.open("chosenPicture", { netErrors: true, answer: slow.respond, model: paid });
    const { page } = h;
    await page.evaluate((all) => {
      const blocked = { get() { throw new Error("blocked"); } };
      Object.defineProperty(window, "localStorage", blocked);
      if (all) Object.defineProperty(window, "sessionStorage", blocked);
    }, fallback === "memory");
    await order(page);
    await slow.finish(page, { status: 502, body: null });
    if (fallback === "session") assert.ok(await page.evaluate(() => Object.keys(sessionStorage).some((k) => k.startsWith("clip-ai-picture:"))));
    await press(page, byText("ใส่ภาพนี้"));
    assert.deepEqual(ask(h)[1].body, ask(h)[0].body);
    assert.equal((await h.calls("picture.choose")).length, 1);
    await h.close();
  });
}

harness.check("search retry clears the error and shows progress", async () => {
  const slow = delayed("/search");
  let first = true;
  const h = await harness.open("chosenPicture", { netErrors: true, answer: (r) => {
    if (first && r.path.endsWith("/search")) { first = false; return { status: 502, body: null }; }
    return slow.respond(r);
  } });
  const { page } = h;
  await press(page, byText("ลองอีกครั้ง"), true);
  await text(page, "กำลังค้นหา");
  assert.equal(await page.$(byText("ลองอีกครั้ง")), null);
  await slow.finish(page, { body: { candidates } });
  await text(page, "ภาพเดิม");
  assert.ok(await page.$(label("ตัวเลือก 1")));
  assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /ลองอีกครั้ง|เชื่อมต่อไม่สำเร็จ|กำลังค้นหา/);
  await h.close();
});

harness.check("search replies out of order keep only the newest pictures", async () => {
  const slow = delayed("/search");
  const h = await harness.open("chosenPicture", { answer: (r) =>
    (r.body as { keyword?: string })?.keyword === "เก่า" ? slow.respond(r) : answer(r) });
  const { page } = h;
  // Model a response already in transit when the earlier search was cancelled.
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = (input, options) => send(input, { ...options, signal: null });
  });
  for (const query of ["เก่า", "ใหม่"]) {
    await replaceText(page, label("ค้นหาภาพ"), query);
    await press(page, label("ค้นหา"));
  }
  assert.ok(await page.$(label("ตัวเลือก 1")));
  await slow.finish(page, { body: { candidates: [{ ...candidates[0], title: "ผลเก่า" }] } });
  assert.equal(await page.$(label("ผลเก่า")), null);
  await press(page, label("ตัวเลือก 1"));
  assert.equal((h.requests.find((r) => r.path.endsWith("/select"))?.body as { keyword: string }).keyword, "ใหม่");
  await h.close();
});

for (const size of sizes) {
  harness.check(`empty search alternatives, count and AI confirmation ${size[0]}`, async () => {
    const more = [...candidates, { ...candidates[0], title: "ตัวเลือก 12", id: "item-12" }];
    const h = await harness.open("chosenPicture", { size, model: paid, answer: (r) =>
      r.path.endsWith("/search") && (r.body as { keyword: string }).keyword !== "ว่าง"
        ? { body: { candidates: more } } : answer(r) });
    const { page } = h;
    const tiles = () => page.$$(".te-pictures [aria-label^=ตัวเลือก]");
    const hidden = more.length - (await tiles()).length;
    assert.ok(hidden > 0);
    await press(page, byText("อีก " + hidden + " ภาพ"), true);
    assert.equal((await tiles()).length, more.length);
    assert.equal(await page.$(".te-more-pictures"), null);
    const searchEmpty = async () => {
      await replaceText(page, label("ค้นหาภาพ"), "ว่าง");
      await press(page, label("ค้นหา"));
      await text(page, "ไม่เจอภาพที่ตรง ลองคำอื่น");
      await text(page, "ภาพอื่นจากคลัง");
    };
    await searchEmpty();
    assert.deepEqual(await measureTimeline(page), {});
    await shoot(page, "empty");
    await press(page, byText("ดอกไม้"), true);
    assert.equal((h.requests.at(-1)?.body as { keyword: string }).keyword, "ดอกไม้");
    await searchEmpty();
    await press(page, label("ตัวเลือก 2"));
    assert.equal((h.requests.at(-1)?.body as { keyword: string }).keyword, "ดอกไม้");
    await press(page, byText("สร้างภาพนี้ด้วย AI 7 เครดิต"), true);
    await text(page, "สร้างภาพใหม่ใช้ 7 เครดิต");
    assert.equal(ask(h).length, 0);
    await press(page, byText("ไม่ใช้"));
    assert.equal(ask(h).length, 0);
    assert.equal(await page.$eval(label("เล่าภาพที่อยากได้"), (el) => (el as HTMLInputElement).value), "ว่าง");
    await press(page, label("กลับไปคลังภาพ"));
    await h.change({ model: { picture: { ai: { allowanceLeft: 2 } } } });
    await press(page, byText("สร้างภาพนี้ด้วย AI สิทธิ์ทดลอง 1 ภาพ"));
    await text(page, "ใช้ภาพ AI 1 ภาพ จากที่เหลือ 2 ภาพ");
    assert.equal(ask(h).length, 0);
    await press(page, byText("สร้างเลย"));
    assert.equal((ask(h)[0].body as { prompt: string }).prompt, "ว่าง");
    await h.close();
  });

  harness.check(`AI examples, striped order and using an earlier picture ${size[0]}`, async () => {
    const slow = delayed("/generate");
    const h = await harness.open("chosenPicture", { model: paid, size, answer: slow.respond });
    const { page } = h;
    await press(page, label("ภาพ AI"));
    await text(page, "ลองเล่าแบบนี้");
    const examples = await page.$$eval(".te-examples button", (buttons) => buttons.map((el) => el.innerText));
    assert.equal(examples.length, 3);
    for (const words of examples) {
      await press(page, byText(words), true);
      assert.equal(await page.$eval(label("เล่าภาพที่อยากได้"), (el) => (el as HTMLInputElement).value), words);
    }
    assert.equal(ask(h).length, 0);
    await press(page, byText("สร้าง 7 เครดิต"));
    await press(page, byText("สร้างเลย"));
    await text(page, "ภาพ AI ที่ขอไว้");
    assert.match(await page.$eval(".te-making .te-art", (el) => getComputedStyle(el).backgroundImage), /gradient/);
    assert.deepEqual(await measureTimeline(page), {});
    await shoot(page, "making");
    await slow.finish(page, { body: { ...ai, imageJobId: "first", src: "/create/news/small.mp4" } });
    assert.equal(await page.$(".te-making"), null);
    // Where there is room the examples stay below the ordered pictures. Elsewhere the next words are typed.
    const stay = await page.evaluate(() => !!document.querySelector(".te-examples")?.checkVisibility());
    assert.equal(stay, size[1] >= 800 && size[0] >= 1024);
    if (stay) await press(page, byText(examples[0]));
    else {
      const field = await page.$(label("เล่าภาพที่อยากได้"));
      await field!.click({ count: 3 });
      await field!.type(examples[0]!);
    }
    await press(page, byText("สร้าง 7 เครดิต"));
    await press(page, byText("สร้างเลย"));
    assert.equal((await page.$$(".te-orders button")).length, 2);
    await shoot(page, "gallery");
    assert.deepEqual(await measureTimeline(page), {});
    await selectWindow(h, 0);
    await press(page, label("ภาพ AI"));
    assert.equal(await page.$(".te-orders"), null);
    await selectWindow(h, 1);
    await press(page, label("ภาพ AI"));
    await press(page, label("ใช้ภาพนี้ " + examples[2]), true);
    assert.equal(ask(h).length, 2);
    assert.equal((await h.now()).model.picture.chosen?.window.edit?.imageJobId, "first");
    await h.close();
  });
}

await harness.finish();
