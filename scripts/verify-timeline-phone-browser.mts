/**
 * Browser verification for task 8a (Phone: frame, gestures, keyboard).
 *
 * Mounts `PhoneEditor` (wrapped with the real `applyHeadlineHookPatchWithFallback` headline rule)
 * and `PhoneClipPreview` via `openTimelineHarness({ parts })`, with plain appropriately-sized boxes
 * standing in for the timeline (task 2), six panels (tasks 5-6), export box (task 7), more menu,
 * and notices (task 4).
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-phone-browser.mts
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { land, shoot } from "./clip-browser-harness.mts";
import { measureTimeline, openTimelineHarness } from "./timeline-browser-harness.mts";

const PHONE_SIZES = [
  [360, 640],
  [390, 664],
  [390, 844],
  [768, 1024],
] as const;

const LANDSCAPE_SIZES = [
  [844, 390],
  [667, 375],
] as const;

const MEASURES = {
  skip: ".te-ph-clip-screen",
  mayScroll: ".te-ph-tl-slot",
} as const;

const PARTS = `
import { GoButton } from "./src/components/create/kit";
import { applyHeadlineHookPatchWithFallback } from "./src/lib/headline-hook";
import { PhoneClipPreview, PhoneEditor } from "./src/app/(dashboard)/video-editor/_v2/timeline/phone";

/** Applies the real headline fallback rules between PhoneEditor and the sample model. */
const PhoneEditorWithRealHeadline = ({ model, session, parts }) => {
  const realModel = {
    ...model,
    headline: {
      ...model.headline,
      set: (patch) => {
        const script = model.words.captions.map((c) => c.text).join(" ");
        const next = applyHeadlineHookPatchWithFallback(
          model.headline.value,
          patch,
          script,
          model.transport.durationMs,
        );
        model.headline.set(next);
      },
    },
  };
  return <PhoneEditor model={realModel} session={session} parts={parts} />;
};

const PlainMoreMenu = ({ model }) => (
  <button
    type="button"
    data-placeholder="more-menu"
    aria-label="อื่น ๆ"
    aria-expanded="false"
    style={{ minWidth: 44, minHeight: 44, padding: "0 8px", display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600 }}
    onClick={() => model.say("อื่น ๆ")}
  >
    <svg className="te-ph-ic" viewBox="0 0 24 24" aria-hidden="true">
      <path className="te-ph-ic-pt" fillRule="evenodd" d="M3 10H7V14H3zM10 10H14V14H10zM17 10H21V14H17z" />
      <path fillRule="evenodd" d="M3 10H7V14H3zM10 10H14V14H10zM17 10H21V14H17z" />
    </svg>
    <span>อื่น ๆ</span>
  </button>
);

const PlainNotices = ({ model }) => (
  model.said ? (
    <div
      role="status"
      data-placeholder="notices"
      style={{ padding: "4px 12px", background: "#0b0b0b", color: "#fff8ee", fontSize: 16, textAlign: "center" }}
    >
      {model.said.words}
    </div>
  ) : null
);

const PlainTimeline = ({ model, rows }) => (
  <div
    data-placeholder="timeline"
    data-rows={rows.join(",")}
    style={{ height: "100%", padding: "8px 12px", display: "flex", flexDirection: "column", gap: 6, color: "#fff8ee" }}
  >
    <p data-te-small style={{ fontSize: 14, color: "#d8ccb8" }}>0:00 · 0:05 · 0:10</p>
    {rows.map((row) => model.rows[row] ? (
      <div
        key={row}
        data-placeholder-row={row}
        style={{
          flex: row === "pictures" ? "2 1 0" : "1 1 0",
          minHeight: 24,
          border: "1px solid #6b645a",
          borderRadius: 3,
          padding: "0 8px",
          display: "flex",
          alignItems: "center",
          fontSize: 14,
          background: row === "captions" ? "#efe3cf" : "#24201b",
          color: row === "captions" ? "#0b0b0b" : "#fff8ee",
        }}
        data-te-small
      >
        {row} ({model.rows[row].cards.length})
      </div>
    ) : null)}
  </div>
);

const makePlainPanel = (label) => function PlainPanel() {
  return (
    <div
      data-placeholder={"panel-" + label}
      style={{ minHeight: 180, display: "flex", flexDirection: "column", gap: 10 }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
        <div style={{ height: 72, borderRadius: 3, background: "#f6ead9", border: "1px solid #d8ccb8", display: "grid", placeItems: "center" }}>
          {label} 1
        </div>
        <div style={{ height: 72, borderRadius: 3, background: "#f6ead9", border: "1px solid #d8ccb8", display: "grid", placeItems: "center" }}>
          {label} 2
        </div>
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
        <span>ค้นหา</span>
        <input
          type="text"
          data-panel-field={label}
          aria-label={"ช่องค้นหา " + label}
          defaultValue={""}
          style={{ flex: 1, minHeight: 44, padding: "0 10px", fontSize: 16, background: "#fff", color: "#0b0b0b", border: "2px solid #0b0b0b", borderRadius: 3 }}
        />
      </label>
      <div style={{ height: 220, flex: "none", borderRadius: 3, background: "#f6ead9", border: "1px dashed #d8ccb8" }} />
      <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
        <span>ท้ายแถบ</span>
        <input
          type="text"
          data-panel-low-field={label}
          aria-label={"ช่องท้ายแถบ " + label}
          defaultValue={""}
          style={{ flex: 1, minHeight: 44, padding: "0 10px", fontSize: 16, background: "#fff", color: "#0b0b0b", border: "2px solid #0b0b0b", borderRadius: 3 }}
        />
      </label>
    </div>
  );
};

const PlainExportBox = ({ model }) => {
  if (!model.exporting.isOpen) return null;
  return (
    <div data-placeholder="export-box" style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <h2 style={{ fontSize: 18, fontWeight: 700 }}>ไฟล์ที่จะได้</h2>
        <button
          type="button"
          aria-label="ปิด"
          style={{ minWidth: 44, minHeight: 44, fontWeight: 700 }}
          onClick={model.exporting.close}
        >
          ปิด
        </button>
      </div>
      <p>{model.exporting.hasMusic ? "ไฟล์ปกติ มีเพลง" : "ไฟล์ปกติ ไม่มีเพลง"}</p>
      <GoButton style={{ width: "100%", minHeight: 50, fontSize: 22 }} onClick={() => model.exporting.start.run()}>
        เริ่มส่งออก
      </GoButton>
    </div>
  );
};

const parts = {
  PhoneEditor: PhoneEditorWithRealHeadline,
  ClipStage: PhoneClipPreview,
  MoreMenu: PlainMoreMenu,
  Notices: PlainNotices,
  Timeline: PlainTimeline,
  ExportBox: PlainExportBox,
  panels: {
    style: makePlainPanel("สไตล์"),
    picture: makePlainPanel("ภาพ"),
    subtitle: makePlainPanel("ซับ"),
    headline: makePlainPanel("พาดหัว"),
    logo: makePlainPanel("โลโก้"),
    music: makePlainPanel("เพลง"),
  },
};
`;

async function setPhoneViewport(page: Page, width: number, height: number) {
  await page.setViewport({
    width,
    height,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
  });
  await land(page);
}

/** Simulates mobile `window.visualViewport` resize/scroll with height, offsetTop and scale. */
async function simulateVisualViewport(page: Page, height: number, offsetTop = 0, scale = 1) {
  await page.evaluate(
    ([nextHeight, nextTop, nextScale]) => {
      type VvStore = { __vvH?: number; __vvT?: number; __vvS?: number; __fakeVv?: EventTarget & Record<string, unknown> };
      const win = window as unknown as VvStore;
      win.__vvH = nextHeight;
      win.__vvT = nextTop;
      win.__vvS = nextScale;
      if (win.__fakeVv) {
        win.__fakeVv.height = nextHeight;
        win.__fakeVv.offsetTop = nextTop;
        win.__fakeVv.pageTop = nextTop;
        win.__fakeVv.scale = nextScale;
        win.__fakeVv.dispatchEvent(new Event("resize"));
        return;
      }
      try {
        Object.defineProperty(window.visualViewport, "height", { get: () => win.__vvH ?? window.innerHeight, configurable: true });
        Object.defineProperty(window.visualViewport, "offsetTop", { get: () => win.__vvT ?? 0, configurable: true });
        Object.defineProperty(window.visualViewport, "scale", { get: () => win.__vvS ?? 1, configurable: true });
        window.visualViewport?.dispatchEvent(new Event("resize"));
      } catch {
        const target = new EventTarget();
        const fake = {
          width: window.innerWidth,
          height: nextHeight,
          offsetLeft: 0,
          offsetTop: nextTop,
          pageLeft: 0,
          pageTop: nextTop,
          scale: nextScale,
          addEventListener: target.addEventListener.bind(target),
          removeEventListener: target.removeEventListener.bind(target),
          dispatchEvent: target.dispatchEvent.bind(target),
        };
        Object.defineProperty(window, "visualViewport", { value: fake, configurable: true });
        win.__fakeVv = fake;
        window.dispatchEvent(new Event("resize"));
      }
    },
    [height, offsetTop, scale] as const,
  );
  await land(page);
}

/** Clears the active input/textarea using select-all + Backspace. */
async function clearFocusedField(page: Page) {
  await page.evaluate(() => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.select();
  });
  await page.keyboard.press("Backspace");
  await land(page);
}

async function run() {
  const harness = await openTimelineHarness({ parts: PARTS });
  const { check, open } = harness;

  check("start screen across 360x640, 390x664, 390x844, 768x1024 with real preview & zero faults", async () => {
    const { page, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false } });
    for (const [width, height] of PHONE_SIZES) {
      await setPhoneViewport(page, width, height);
      await shoot(page, "phone-start");

      const previewOk = await page.evaluate(() => {
        const frame = document.querySelector(".te-ph-frame");
        const video = frame?.querySelector("video");
        const layers = frame?.querySelector(".te-ph-clip-layers");
        const rect = frame?.getBoundingClientRect();
        return Boolean(video && layers && rect && rect.width > 70 && rect.height > 120);
      });
      assert.equal(previewOk, true, `real clip preview mounted at ${width}x${height}`);

      const rows = await page.$eval('[data-placeholder="timeline"]', (el) => el.getAttribute("data-rows"));
      assert.equal(rows, "pictures,captions");

      const scrolled = await page.evaluate(() => ({
        x: document.documentElement.scrollLeft,
        y: document.documentElement.scrollTop,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
      }));
      assert.deepEqual(scrolled, { x: 0, y: 0, overflowX: 0 }, `no scroll at ${width}x${height}`);

      assert.deepEqual(await measureTimeline(page, { main: true, ...MEASURES }), {}, `start at ${width}x${height}`);
    }
    await close();
  });

  check("all six tools open with เสร็จ as the sole primary action (no ส่งออกคลิป)", async () => {
    const { page, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false } });
    await setPhoneViewport(page, 390, 844);

    const tabs = [
      ["style", "สไตล์"],
      ["picture", "ภาพ"],
      ["subtitle", "ซับ"],
      ["headline", "พาดหัว"],
      ["logo", "โลโก้"],
      ["music", "เพลง"],
    ] as const;

    for (const [tabId, label] of tabs) {
      await page.click(`[data-phone-tab="${tabId}"]`);
      await land(page);
      await shoot(page, `phone-tool-${tabId}`);

      assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "tool");
      assert.ok(await page.$(`[data-placeholder="panel-${label}"]`), `panel placeholder for ${label} mounted`);
      assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, `tool ${tabId} at 390x844`);
    }

    for (const [width, height] of [[360, 640], [390, 664], [768, 1024]] as const) {
      await setPhoneViewport(page, width, height);
      assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, `tool music at ${width}x${height}`);
    }

    await setPhoneViewport(page, 390, 844);
    await page.click(".te-ph-done");
    await land(page);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "home");
    assert.deepEqual(await measureTimeline(page, { main: true, ...MEASURES }), {}, "returned home");
    await close();
  });

  check("ทุกแถว (all rows), ซับทั้งหมด (full list), ดูเต็มจอ (full screen), and export sheet", async () => {
    const { page, now, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false } });
    await setPhoneViewport(page, 390, 844);

    await page.click(".te-ph-rows-btn");
    await land(page);
    await shoot(page, "phone-rows");
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "rows");
    assert.equal(
      await page.$eval('[data-placeholder="timeline"]', (el) => el.getAttribute("data-rows")),
      "pictures,captions,headline,presenter,voice,music",
    );
    for (const [width, height] of PHONE_SIZES) {
      await setPhoneViewport(page, width, height);
      assert.deepEqual(await measureTimeline(page, { main: true, ...MEASURES }), {}, `rows at ${width}x${height}`);
    }
    await setPhoneViewport(page, 390, 844);
    await page.click(".te-ph-done");
    await land(page);

    await page.click(".te-ph-all-btn");
    await land(page);
    await shoot(page, "phone-list");
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "list");
    assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, "list at 390x844");
    await page.click(".te-ph-done");
    await land(page);

    await page.click(".te-ph-fs-btn");
    await land(page);
    await shoot(page, "phone-full");
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "full");
    for (const [width, height] of PHONE_SIZES) {
      await setPhoneViewport(page, width, height);
      assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, `full at ${width}x${height}`);
    }
    await setPhoneViewport(page, 390, 844);
    await page.click(".te-ph-full-back");
    await land(page);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "home");

    await page.click(".te-ph-go");
    await land(page);
    await shoot(page, "phone-export");
    assert.equal((await now()).model.exporting.isOpen, true);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "export");
    assert.ok(await page.$('[data-placeholder="export-box"]'));
    assert.deepEqual(await measureTimeline(page, { main: true, ...MEASURES }), {}, "export at 390x844");
    await close();
  });

  check("writing rules: real headline fallback + newline, stable caption id, clip name commit/Esc, IME Enter", async () => {
    const { page, calls, now, change, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false } });
    await setPhoneViewport(page, 390, 844);

    // 1 + 7. Real headline rules: emptying line 1 stays empty (does not refill script), keeps line 2, re-enables on typing; preserves \n.
    const initialHeadline = (await now()).model.headline.value;
    await change({ clip: { headline: { ...initialHeadline, headline: "หัวเรื่องเดิม", subheadline: "บรรทัดรอง", enabled: true } } });
    await page.click('[data-phone-tab="headline"]');
    await land(page);
    await page.click('[data-phone-opener="write-headline-1"]');
    await land(page);
    assert.equal(await page.$(".te-ph-caps-scroll"), null, "caption list steps aside while writing headline");

    await clearFocusedField(page);
    const afterClear = (await now()).model.headline.value;
    assert.equal(afterClear.headline, "", "headline stays empty with real applyHeadlineHookPatchWithFallback");
    assert.equal(afterClear.subheadline, "บรรทัดรอง", "line 2 is not lost");

    await page.keyboard.type("ใหม่");
    await land(page);
    const afterType = (await now()).model.headline.value;
    assert.equal(afterType.headline, "ใหม่", "new words are not mixed with script fallback");
    assert.equal(afterType.enabled, true, "first non-blank letter turns headline back on");
    assert.equal(afterType.subheadline, "บรรทัดรอง");

    // 7. Existing line break in line 1 of an old headline is kept while typing.
    await change({ clip: { headline: { ...afterType, headline: "บรรทัดหนึ่ง\nบรรทัดสอง" } } });
    await page.evaluate(() => {
      const ta = document.querySelector<HTMLTextAreaElement>(".te-ph-write textarea")!;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    });
    await page.keyboard.type("!");
    await land(page);
    assert.equal((await now()).model.headline.value.headline, "บรรทัดหนึ่ง\nบรรทัดสอง!", "newline in line 1 preserved");

    // 9. Enter during IME composition does not close the write bar.
    await page.evaluate(() => {
      const ta = document.querySelector(".te-ph-write textarea")!;
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
    });
    await land(page);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "write", "composing Enter keeps bar open");

    await page.click(".te-ph-done");
    await land(page);
    await page.click(".te-ph-done"); // close headline tool
    await land(page);

    // 3. Caption writing follows card id when an earlier card disappears, and closes with `say` when the edited card disappears.
    await page.click('[data-phone-opener="write-caption"]'); // editing caption-1 ("30")
    await land(page);
    await page.keyboard.type(" A");
    await land(page);
    const beforeDrop = (await now()).model.rows.captions.cards;
    assert.equal(beforeDrop[1].text, "30 A");

    // Remove the card BEFORE caption-1 (caption-0).
    await change({
      clip: {
        captions: beforeDrop.slice(1).map(({ text, startMs, endMs }) => ({ text, startMs, endMs })),
        captionIds: beforeDrop.slice(1).map(({ id }) => id),
      },
    });
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "write");
    assert.equal(await page.$eval(".te-ph-field span", (el) => el.textContent), "ซับ 1");
    await page.keyboard.type(" B");
    await land(page);
    const afterEarlierDrop = (await now()).model.rows.captions.cards;
    assert.equal(afterEarlierDrop[0].id, "caption-1");
    assert.equal(afterEarlierDrop[0].text, "30 A B", "typing continues in the same card id");
    assert.equal(afterEarlierDrop[1].text, beforeDrop[2].text, "neighbour caption untouched");
    await page.click(".te-ph-done");
    await land(page);

    // Open write bar on the LAST card, then delete that card underneath it.
    const allCards = (await now()).model.rows.captions.cards;
    const lastCard = allCards.at(-1)!;
    await page.click(".te-ph-all-btn");
    await land(page);
    await page.click(`[data-phone-edit-card="${lastCard.id}"]`);
    await land(page);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "write");

    await change({
      clip: {
        captions: allCards.slice(0, -1).map(({ text, startMs, endMs }) => ({ text, startMs, endMs })),
        captionIds: allCards.slice(0, -1).map(({ id }) => id),
      },
    });
    assert.notEqual(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "write", "bar closes when edited card is gone");
    assert.ok((await now()).model.said?.words.includes("ไม่อยู่แล้ว"), "notifies user via model.say");
    await page.click(".te-ph-done"); // close list
    await land(page);

    // 4. Clip name: emptying + Esc or เสร็จ never calls setName; committing new text calls setName once.
    const origName = (await now()).model.name;
    await page.click(".te-ph-title-btn");
    await land(page);
    await clearFocusedField(page);
    await page.keyboard.press("Escape");
    await land(page);
    assert.deepEqual(await calls("setName"), [], "Esc after emptying never calls setName");
    assert.equal((await now()).model.name, origName);

    await page.click(".te-ph-title-btn");
    await land(page);
    await clearFocusedField(page);
    await page.click(".te-ph-done");
    await land(page);
    assert.deepEqual(await calls("setName"), [], "blank เสร็จ never calls setName");
    assert.equal((await now()).model.name, origName);

    await page.click(".te-ph-title-btn");
    await land(page);
    await clearFocusedField(page);
    await page.keyboard.type("ชื่อใหม่");
    await page.click(".te-ph-done");
    await land(page);
    assert.deepEqual(await calls("setName"), [["setName", "ชื่อใหม่"]], "setName called once on commit");
    assert.equal((await now()).model.name, "ชื่อใหม่");

    // 1 (round 2): type, blur (saves), type again, เสร็จ (saves again); then save on blur, type more, Esc keeps last saved name.
    await page.click(".te-ph-title-btn");
    await land(page);
    await page.keyboard.type(" A");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await land(page);
    assert.equal((await now()).model.name, "ชื่อใหม่ A", "blur saves first edit");
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "write", "bar stays open after blur");

    await page.focus(".te-ph-write input");
    await page.keyboard.type(" B");
    await page.click(".te-ph-done");
    await land(page);
    assert.equal((await now()).model.name, "ชื่อใหม่ A B", "typing after blur is saved on เสร็จ");

    await page.click(".te-ph-title-btn");
    await land(page);
    await page.keyboard.type(" C");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await land(page);
    assert.equal((await now()).model.name, "ชื่อใหม่ A B C");
    const callsAfterBlurSave = (await calls("setName")).length;
    await page.focus(".te-ph-write input");
    await page.keyboard.type(" D");
    await page.keyboard.press("Escape");
    await land(page);
    assert.equal((await now()).model.name, "ชื่อใหม่ A B C", "Esc reverts to last saved name");
    assert.equal((await calls("setName")).length, callsAfterBlurSave, "Esc after blur-save does not save unsaved tail");
    await close();
  });

  check("long wrapped headline in write bar at 360x640 and 390x664 above keyboard", async () => {
    const { page, now, change, close } = await open("chosenCaption", { size: [360, 640], desk: { toolOpen: false } });
    const sampleHeadline = (await now()).model.headline.value;
    const LONG_58 = "วิธีเล่าเรื่องสั้นให้คนดูหยุดฟังตั้งแต่สามวินาทีแรกทุกคลิป";
    assert.equal([...LONG_58].length, 58);

    const cases = [
      { size: [360, 640] as const, vvH: 350, label: "360x640" },
      { size: [390, 664] as const, vvH: 370, label: "390x664" },
    ];

    for (const { size: [width, height], vvH, label } of cases) {
      await setPhoneViewport(page, width, height);
      await simulateVisualViewport(page, height, 0, 1);

      // Start with the sample headline (25 chars) and open headline write bar.
      await change({ clip: { headline: { ...sampleHeadline, enabled: true } } });
      await page.click('[data-phone-tab="headline"]');
      await land(page);
      await page.click('[data-phone-opener="write-headline-1"]');
      await land(page);
      await simulateVisualViewport(page, vvH, 0, 1);

      const sampleGeom = await page.evaluate(() => {
        const ta = document.querySelector<HTMLTextAreaElement>(".te-ph-write textarea")!;
        const clip = document.querySelector(".te-ph-frame")!.getBoundingClientRect();
        const bar = document.querySelector(".te-ph-write")!.getBoundingClientRect();
        return { scrollH: ta.scrollHeight, clientH: ta.clientHeight, clipTop: clip.top, clipBottom: clip.bottom, barTop: bar.top, barBottom: bar.bottom };
      });
      assert.ok(sampleGeom.scrollH <= sampleGeom.clientH + 2, `sample headline not cut at ${label}: ${JSON.stringify(sampleGeom)}`);
      assert.ok(sampleGeom.clipBottom <= sampleGeom.barTop + 1 && sampleGeom.barBottom <= vvH + 1, `sample headline & clip whole at ${label}: ${JSON.stringify(sampleGeom)}`);

      // Now type/set a 58-letter headline: textarea grows and bar + clip remain whole above keyboard.
      await change({ clip: { headline: { ...sampleHeadline, headline: LONG_58, enabled: true } } });
      await land(page);
      await shoot(page, `phone-headline-long-${label}`);

      const longGeom = await page.evaluate(() => {
        const ta = document.querySelector<HTMLTextAreaElement>(".te-ph-write textarea")!;
        const clip = document.querySelector(".te-ph-frame")!.getBoundingClientRect();
        const bar = document.querySelector(".te-ph-write")!.getBoundingClientRect();
        const isLandscape = document.querySelector(".te-ph")!.classList.contains("is-landscape");
        return {
          scrollH: ta.scrollHeight,
          clientH: ta.clientHeight,
          clipTop: clip.top,
          clipBottom: clip.bottom,
          clipHeight: clip.height,
          barTop: bar.top,
          barBottom: bar.bottom,
          isLandscape,
        };
      });
      assert.equal(longGeom.isLandscape, false, `portrait keyboard never flips to landscape at ${label}`);
      assert.ok(longGeom.scrollH <= longGeom.clientH + 2, `58-letter headline not cut at ${label}: ${JSON.stringify(longGeom)}`);
      assert.ok(longGeom.clipTop >= 0 && longGeom.clipHeight >= 48 && longGeom.clipBottom <= longGeom.barTop + 1, `clip clear of grown bar at ${label}: ${JSON.stringify(longGeom)}`);
      assert.ok(longGeom.barBottom <= vvH + 1, `grown write bar stays inside visualViewport at ${label}: ${JSON.stringify(longGeom)}`);

      await page.click(".te-ph-done"); // close write bar
      await land(page);
      await page.click(".te-ph-done"); // close headline tool
      await land(page);
    }
    await close();
  });

  check("keyboard visualViewport (offsetTop, scale guard) and landscape phones (844x390, 667x375)", async () => {
    const { page, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false } });
    await setPhoneViewport(page, 390, 844);

    // visualViewport.scale > 1.01 (manual zoom) is NOT treated as an open keyboard.
    await simulateVisualViewport(page, 450, 0, 1.5);
    assert.equal(await page.$eval(".te-ph", (el) => el.classList.contains("is-kbd")), false, "zoom scale != keyboard");
    await simulateVisualViewport(page, 844, 0, 1);

    // Open caption write bar with reduced visualViewport + offsetTop > 0.
    await page.click('[data-phone-opener="write-caption"]');
    await land(page);
    await simulateVisualViewport(page, 450, 120, 1);
    await shoot(page, "phone-keyboard-caption");

    const offsetGeom = await page.evaluate(() => {
      const root = document.querySelector(".te-ph")!.getBoundingClientRect();
      const clip = document.querySelector(".te-ph-frame")!.getBoundingClientRect();
      const input = document.querySelector<HTMLInputElement>(".te-ph-write input")!.getBoundingClientRect();
      return {
        rootTop: root.top,
        clipTop: clip.top,
        clipBottom: clip.bottom,
        clipHeight: clip.height,
        inputTop: input.top,
        inputBottom: input.bottom,
        fontSize: parseFloat(getComputedStyle(document.querySelector(".te-ph-write input")!).fontSize),
      };
    });
    assert.ok(Math.abs(offsetGeom.rootTop - 120) <= 2, `offsetTop moves frame: ${JSON.stringify(offsetGeom)}`);
    assert.ok(offsetGeom.clipTop >= 119 && offsetGeom.clipBottom <= 571 && offsetGeom.clipHeight >= 100, `clip inside viewport: ${JSON.stringify(offsetGeom)}`);
    assert.ok(offsetGeom.inputTop >= offsetGeom.clipBottom - 1 && offsetGeom.inputBottom <= 571, `input inside viewport below clip: ${JSON.stringify(offsetGeom)}`);
    assert.ok(offsetGeom.fontSize >= 16);

    // Restore offsetTop to 0 and test full measureTimeline on keyboard open.
    await simulateVisualViewport(page, 450, 0, 1);
    assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, "caption keyboard open");
    await page.click(".te-ph-done");
    await land(page);
    await simulateVisualViewport(page, 844, 0, 1);

    // 3 + 4 (round 2): portrait phone (360x640) with keyboard open in a tool stays portrait (never is-landscape),
    // and a field low in the panel scrolls into view above the keyboard.
    await setPhoneViewport(page, 360, 640);
    await simulateVisualViewport(page, 640, 0, 1);
    await page.click('[data-phone-tab="style"]');
    await land(page);
    await page.focus('[data-panel-low-field="สไตล์"]');
    await simulateVisualViewport(page, 300, 0, 1);
    const lowFieldGeom = await page.evaluate(() => {
      const root = document.querySelector(".te-ph")!;
      const clip = document.querySelector(".te-ph-frame")!.getBoundingClientRect();
      const input = document.querySelector<HTMLInputElement>('[data-panel-low-field="สไตล์"]')!.getBoundingClientRect();
      return {
        isLandscape: root.classList.contains("is-landscape"),
        clipTop: clip.top,
        clipBottom: clip.bottom,
        clipHeight: clip.height,
        inputTop: input.top,
        inputBottom: input.bottom,
      };
    });
    assert.equal(lowFieldGeom.isLandscape, false, "360x640 with 300px keyboard stays portrait");
    assert.ok(lowFieldGeom.clipTop >= 0 && lowFieldGeom.clipHeight >= 50 && lowFieldGeom.clipBottom <= 301, `clip visible: ${JSON.stringify(lowFieldGeom)}`);
    assert.ok(lowFieldGeom.inputTop >= 0 && lowFieldGeom.inputBottom <= 301, `low panel field scrolled above keyboard: ${JSON.stringify(lowFieldGeom)}`);
    await page.click(".te-ph-done");
    await land(page);
    await simulateVisualViewport(page, 640, 0, 1);

    // 10. Landscape phones (844x390, 667x375): ส่งออกคลิป & ดูเต็มจอ reachable on home; clip never covers write field under keyboard.
    for (const [width, height] of LANDSCAPE_SIZES) {
      await setPhoneViewport(page, width, height);
      await simulateVisualViewport(page, height, 0, 1);

      const homeReachable = await page.evaluate(() => {
        const checkBtn = (sel: string) => {
          const btn = document.querySelector<HTMLElement>(sel);
          if (!btn) return { ok: false, reason: `missing ${sel}` };
          btn.scrollIntoView({ block: "center", behavior: "instant" });
          const r = btn.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          const inView = r.top >= -1 && r.bottom <= window.innerHeight + 1 && r.left >= -1 && r.right <= window.innerWidth + 1;
          return { ok: inView && r.height >= 43.5 && Boolean(top && btn.contains(top)), rect: r };
        };
        return {
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
          exportBtn: checkBtn(".te-ph-go"),
          fullBtn: checkBtn(".te-ph-fs-btn"),
        };
      });
      assert.equal(homeReachable.overflowX, 0, `no sideways overflow at ${width}x${height}`);
      assert.equal(homeReachable.exportBtn.ok, true, `ส่งออกคลิป reachable at ${width}x${height}: ${JSON.stringify(homeReachable.exportBtn)}`);
      assert.equal(homeReachable.fullBtn.ok, true, `ดูเต็มจอ reachable at ${width}x${height}: ${JSON.stringify(homeReachable.fullBtn)}`);

      // Landscape with keyboard open (180px free height): clip must NOT cover the writing field.
      await page.click('[data-phone-opener="write-caption"]');
      await land(page);
      await simulateVisualViewport(page, 180, 0, 1);
      const kbdLandscape = await page.evaluate(() => {
        const clip = document.querySelector(".te-ph-frame")!.getBoundingClientRect();
        const write = document.querySelector(".te-ph-write")!.getBoundingClientRect();
        const input = document.querySelector(".te-ph-write input")!.getBoundingClientRect();
        const hit = document.elementFromPoint(input.left + input.width / 2, input.top + input.height / 2);
        return {
          clipBottom: clip.bottom,
          writeTop: write.top,
          inputBottom: input.bottom,
          inputUncovered: Boolean(hit && (hit === document.querySelector(".te-ph-write input") || document.querySelector(".te-ph-write")!.contains(hit))),
        };
      });
      assert.ok(kbdLandscape.clipBottom <= kbdLandscape.writeTop + 1, `clip does not cover write bar at ${width}x180: ${JSON.stringify(kbdLandscape)}`);
      assert.ok(kbdLandscape.inputBottom <= 181 && kbdLandscape.inputUncovered, `input visible and uncovered at ${width}x180: ${JSON.stringify(kbdLandscape)}`);

      await page.click(".te-ph-done");
      await land(page);
      await simulateVisualViewport(page, height, 0, 1);
    }
    await close();
  });

  check("focus returns to opener and Escape closes topmost overlay", async () => {
    const { page, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false } });
    await setPhoneViewport(page, 390, 844);

    const checkOverlay = async (openerSel: string, expectedMode: string) => {
      await page.focus(openerSel);
      await page.click(openerSel);
      await land(page);
      assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), expectedMode);
      await page.keyboard.press("Escape");
      await land(page);
      assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "home");
      const focusedBack = await page.evaluate((sel) => Boolean(document.activeElement?.matches(sel)), openerSel);
      assert.equal(focusedBack, true, `focus returned to ${openerSel} after closing ${expectedMode}`);
    };

    await checkOverlay(".te-ph-rows-btn", "rows");
    await checkOverlay(".te-ph-all-btn", "list");
    await checkOverlay(".te-ph-fs-btn", "full");
    await checkOverlay('[data-phone-tab="style"]', "tool");
    await checkOverlay('[data-phone-opener="write-caption"]', "write");
    await close();
  });

  check("touch gestures, safe areas, rapid scrub, multi-step two-finger guard, and no commandPreview", async () => {
    const { page, calls, now, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false } });
    await setPhoneViewport(page, 390, 844);

    // 1. Safe areas stay free.
    await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>(".te-ph")!;
      el.style.setProperty("--ph-safe-top", "44px");
      el.style.setProperty("--ph-safe-bottom", "34px");
      el.style.setProperty("--ph-safe-left", "8px");
      el.style.setProperty("--ph-safe-right", "8px");
    });
    await land(page);
    const safeViolations = await page.evaluate(() => {
      const W = window.innerWidth;
      const H = window.innerHeight;
      const bad: string[] = [];
      for (const node of document.querySelectorAll<HTMLElement>(".te-ph button, .te-ph-frame")) {
        if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
        const r = node.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        if (r.top < 43.5) bad.push(`top (${Math.round(r.top)}): ${node.className}`);
        if (r.bottom > H - 33.5) bad.push(`bottom (${Math.round(r.bottom)}): ${node.className}`);
        if (r.left < 7.5) bad.push(`left (${Math.round(r.left)}): ${node.className}`);
        if (r.right > W - 7.5) bad.push(`right (${Math.round(r.right)}): ${node.className}`);
      }
      return bad;
    });
    assert.deepEqual(safeViolations, [], "safe areas kept free");
    await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>(".te-ph")!;
      for (const prop of ["--ph-safe-top", "--ph-safe-bottom", "--ph-safe-left", "--ph-safe-right"]) el.style.removeProperty(prop);
    });
    await land(page);

    // 2. Rapid scrub on segmented bar: stale video timeupdate must never overwrite a newer jump.
    const mapBox = await page.$eval(".te-ph-map", (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top + r.height / 2, w: r.width };
    });
    await page.mouse.move(mapBox.x + mapBox.w * 0.2, mapBox.y);
    await page.mouse.down();
    await page.mouse.move(mapBox.x + mapBox.w * 0.4, mapBox.y);
    await page.mouse.move(mapBox.x + mapBox.w * 0.65, mapBox.y);
    await page.mouse.up();
    // Wait deterministically for the video element to finish seeking (no bare sleep).
    await page.waitForFunction(() => {
      const v = document.querySelector<HTMLVideoElement>(".te-ph-clip-screen video");
      return !v || !v.seeking;
    });
    await land(page);
    const afterScrub = await now();
    assert.ok(afterScrub.timeMs > afterScrub.model.transport.durationMs * 0.5, `scrubbed to ${afterScrub.timeMs}ms`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollTop + document.documentElement.scrollLeft), 0);

    // 3. Multi-step two-finger gesture: prevents page zoom at every step, and phone frame does NOT mutate zoom (task 2 owns timeline pinch).
    const zoomBefore = (await now()).model.view.zoom;
    const pinchResult = await page.evaluate(() => {
      const makeTouch = (target: EventTarget, id: number, x: number, y: number) =>
        new Touch({ identifier: id, target, clientX: x, clientY: y, pageX: x, pageY: y });
      const runSteps = (el: Element, dists: number[]) => {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const first = dists[0];
        const startCancelled = !el.dispatchEvent(new TouchEvent("touchstart", {
          cancelable: true, bubbles: true,
          touches: [makeTouch(el, 1, cx - first / 2, cy), makeTouch(el, 2, cx + first / 2, cy)],
        }));
        const movesCancelled = dists.slice(1).map((d) => !el.dispatchEvent(new TouchEvent("touchmove", {
          cancelable: true, bubbles: true,
          touches: [makeTouch(el, 1, cx - d / 2, cy), makeTouch(el, 2, cx + d / 2, cy)],
        })));
        el.dispatchEvent(new TouchEvent("touchend", { cancelable: true, bubbles: true, touches: [] }));
        return { startCancelled, allMovesCancelled: movesCancelled.every(Boolean) };
      };
      return {
        tl: runSteps(document.querySelector(".te-ph-tl-slot")!, [80, 100, 120, 140, 160, 180]),
        pv: runSteps(document.querySelector(".te-ph-frame")!, [80, 110, 140, 170]),
      };
    });
    assert.deepEqual(pinchResult, {
      tl: { startCancelled: true, allMovesCancelled: true },
      pv: { startCancelled: true, allMovesCancelled: true },
    });
    assert.equal((await now()).model.view.zoom, zoomBefore, "phone frame does not alter zoom");
    assert.deepEqual(await calls("view.setZoom"), [], "no setZoom from phone frame");

    // 4. Hovering command buttons on phone never calls commandPreview.point (no bare sleep).
    await page.hover('[data-phone-command="caption-merge"]');
    await land(page);
    assert.deepEqual(await calls("commandPreview.point"), [], "no commandPreview on phone");
    await close();
  });

  await harness.finish();
}

void run();
