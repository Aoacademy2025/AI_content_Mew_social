/**
 * Browser verification for task 8a (Phone: frame, gestures, keyboard).
 *
 * Mounts `PhoneEditor` and `PhoneClipPreview` via `openTimelineHarness({ parts })` with plain
 * appropriately-sized boxes standing in for the timeline (task 2), six panels (tasks 5-6),
 * export box (task 7), more menu and notices (task 4).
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

const MEASURES = {
  skip: ".te-ph-clip-screen",
  mayScroll: ".te-ph-tl-slot",
} as const;

const PARTS = `
import { GoButton } from "./src/components/create/kit";
import { PhoneClipPreview, PhoneEditor } from "./src/app/(dashboard)/video-editor/_v2/timeline/phone";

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
  PhoneEditor,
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

/** Simulates a mobile virtual keyboard reducing `window.visualViewport.height` and firing resize. */
async function simulateVisualViewport(page: Page, height: number, offsetTop = 0) {
  await page.evaluate(
    ([nextHeight, nextTop]) => {
      const target = new EventTarget();
      const fake = {
        width: window.innerWidth,
        height: nextHeight,
        offsetLeft: 0,
        offsetTop: nextTop,
        pageLeft: 0,
        pageTop: nextTop,
        scale: 1,
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
        dispatchEvent: target.dispatchEvent.bind(target),
      };
      const existing = window.visualViewport;
      if (existing && !("__fakeVv" in window)) {
        Object.defineProperty(window, "__origVv", { value: existing, configurable: true });
      }
      // Patch height/offsetTop on the live visualViewport when configurable, else replace window.visualViewport.
      const prev = (window as unknown as { __fakeVv?: EventTarget & Record<string, unknown> }).__fakeVv;
      if (prev) {
        prev.height = nextHeight;
        prev.offsetTop = nextTop;
        prev.pageTop = nextTop;
        prev.dispatchEvent(new Event("resize"));
        return;
      }
      try {
        Object.defineProperty(window.visualViewport, "height", { get: () => (window as unknown as { __vvH: number }).__vvH, configurable: true });
        Object.defineProperty(window.visualViewport, "offsetTop", { get: () => (window as unknown as { __vvT: number }).__vvT, configurable: true });
        (window as unknown as { __vvH: number }).__vvH = nextHeight;
        (window as unknown as { __vvT: number }).__vvT = nextTop;
        window.visualViewport?.dispatchEvent(new Event("resize"));
      } catch {
        Object.defineProperty(window, "visualViewport", { value: fake, configurable: true });
        (window as unknown as { __fakeVv: unknown }).__fakeVv = fake;
        window.dispatchEvent(new Event("resize"));
      }
    },
    [height, offsetTop] as const,
  );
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

      // Verify real preview video + overlay layers from PostPhaseMobile are mounted.
      const previewOk = await page.evaluate(() => {
        const frame = document.querySelector(".te-ph-frame");
        const video = frame?.querySelector("video");
        const layers = frame?.querySelector(".te-ph-clip-layers");
        const rect = frame?.getBoundingClientRect();
        return Boolean(video && layers && rect && rect.width > 70 && rect.height > 120);
      });
      assert.equal(previewOk, true, `real clip preview mounted at ${width}x${height}`);

      // Home timeline slot receives only pictures and captions.
      const rows = await page.$eval('[data-placeholder="timeline"]', (el) => el.getAttribute("data-rows"));
      assert.equal(rows, "pictures,captions");

      // Zero page scroll.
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

      const mode = await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode"));
      assert.equal(mode, "tool");
      const panelExists = await page.$(`[data-placeholder="panel-${label}"]`);
      assert.ok(panelExists, `panel placeholder for ${label} is mounted`);
      // "ส่งออกคลิป" must not be shown while a tool is open (`main: false`).
      assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, `tool ${tabId} at 390x844`);
    }

    // Check compact size (360x640) and tablet (768x1024) with a tool open.
    for (const [width, height] of [[360, 640], [390, 664], [768, 1024]] as const) {
      await setPhoneViewport(page, width, height);
      assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, `tool music at ${width}x${height}`);
    }

    // Pressing "เสร็จ" returns to home and restores "ส่งออกคลิป".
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

    // 1. All rows ("ทุกแถว") across all four sizes.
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
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "home");

    // 2. Full caption list ("ซับทั้งหมด").
    await page.click(".te-ph-all-btn");
    await land(page);
    await shoot(page, "phone-list");
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "list");
    assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, "list at 390x844");
    await page.click(".te-ph-done");
    await land(page);

    // 3. Full screen ("ดูเต็มจอ") and return to prior mode.
    await page.click(".te-ph-fs-btn");
    await land(page);
    await shoot(page, "phone-full");
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "full");
    assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, "full at 390x844");
    for (const [width, height] of [[360, 640], [390, 664], [768, 1024]] as const) {
      await setPhoneViewport(page, width, height);
      assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, `full at ${width}x${height}`);
    }
    await setPhoneViewport(page, 390, 844);
    await page.click(".te-ph-full-back");
    await land(page);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "home");

    // 4. Export sheet: phone hides its own "ส่งออกคลิป" so ExportBox owns the single main button.
    await page.click(".te-ph-go");
    await land(page);
    await shoot(page, "phone-export");
    assert.equal((await now()).model.exporting.isOpen, true);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "export");
    assert.ok(await page.$('[data-placeholder="export-box"]'));
    assert.deepEqual(await measureTimeline(page, { main: true, ...MEASURES }), {}, "export at 390x844");
    await close();
  });

  check("keyboard open with reduced visualViewport keeps both open field and clip visible", async () => {
    const { page, now, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false } });
    await setPhoneViewport(page, 390, 844);

    // Open caption write bar by clicking "แก้คำ" in command row.
    await page.click(".te-ph-cmd-btn");
    await land(page);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "write");

    // Shrink visualViewport to simulate a 390px-tall on-screen keyboard on 390x844.
    await simulateVisualViewport(page, 450, 0);
    await shoot(page, "phone-keyboard-caption");

    const captionGeom = await page.evaluate(() => {
      const clip = document.querySelector(".te-ph-frame")!.getBoundingClientRect();
      const input = document.querySelector<HTMLInputElement>(".te-ph-write input")!.getBoundingClientRect();
      const fontSize = parseFloat(getComputedStyle(document.querySelector(".te-ph-write input")!).fontSize);
      return {
        clipTop: clip.top,
        clipBottom: clip.bottom,
        clipHeight: clip.height,
        inputTop: input.top,
        inputBottom: input.bottom,
        inputHeight: input.height,
        fontSize,
      };
    });
    assert.ok(captionGeom.clipTop >= 0 && captionGeom.clipBottom <= 451 && captionGeom.clipHeight >= 100, `clip stays visible: ${JSON.stringify(captionGeom)}`);
    assert.ok(captionGeom.inputTop >= captionGeom.clipBottom - 2 && captionGeom.inputBottom <= 451, `input stays visible above keyboard: ${JSON.stringify(captionGeom)}`);
    assert.ok(captionGeom.fontSize >= 16, "input font-size >= 16px prevents iOS zoom");

    // Type live into caption field and verify model updates.
    await page.keyboard.type(" ดีมาก");
    await land(page);
    assert.ok((await now()).model.words.captions[1].text.endsWith("ดีมาก"));
    assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, "caption keyboard open");

    // Close caption write bar.
    await page.click(".te-ph-done");
    await land(page);
    await simulateVisualViewport(page, 844, 0);

    // Open headline tool -> tap headline line 1 -> caption list steps aside; check reduced visualViewport.
    await page.click('[data-phone-tab="headline"]');
    await land(page);
    await page.click(".te-ph-word-btn");
    await land(page);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-write")), "headline");
    assert.equal(await page.$(".te-ph-caps-scroll"), null, "caption list steps aside while writing headline");

    await simulateVisualViewport(page, 450, 0);
    await shoot(page, "phone-keyboard-headline");

    const headlineGeom = await page.evaluate(() => {
      const clip = document.querySelector(".te-ph-frame")!.getBoundingClientRect();
      const inputs = [...document.querySelectorAll(".te-ph-write input")].map((el) => el.getBoundingClientRect());
      return {
        clipTop: clip.top,
        clipBottom: clip.bottom,
        clipHeight: clip.height,
        firstBottom: inputs[0].bottom,
        secondBottom: inputs[1].bottom,
      };
    });
    assert.ok(headlineGeom.clipTop >= 0 && headlineGeom.clipHeight >= 100 && headlineGeom.clipBottom <= 451, `clip visible: ${JSON.stringify(headlineGeom)}`);
    assert.ok(headlineGeom.firstBottom <= 451 && headlineGeom.secondBottom <= 451, `both headline inputs visible: ${JSON.stringify(headlineGeom)}`);
    assert.deepEqual(await measureTimeline(page, { main: false, ...MEASURES }), {}, "headline keyboard open");

    // Also test a field inside an open tool panel with reduced visualViewport.
    await page.click(".te-ph-done");
    await land(page);
    await page.focus('[data-panel-field="พาดหัว"]');
    await simulateVisualViewport(page, 460, 0);
    const panelFieldGeom = await page.evaluate(() => {
      const clip = document.querySelector(".te-ph-frame")!.getBoundingClientRect();
      const input = document.querySelector<HTMLInputElement>('[data-panel-field="พาดหัว"]')!.getBoundingClientRect();
      return { clipTop: clip.top, clipBottom: clip.bottom, clipHeight: clip.height, inputTop: input.top, inputBottom: input.bottom };
    });
    assert.ok(panelFieldGeom.clipTop >= 0 && panelFieldGeom.clipHeight >= 100 && panelFieldGeom.clipBottom <= 461, `tool clip visible: ${JSON.stringify(panelFieldGeom)}`);
    assert.ok(panelFieldGeom.inputTop >= 0 && panelFieldGeom.inputBottom <= 461, `tool input visible: ${JSON.stringify(panelFieldGeom)}`);
    await close();
  });

  check("touch gestures, safe areas, and no commandPreview on phone", async () => {
    const { page, calls, now, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false } });
    await setPhoneViewport(page, 390, 844);

    // 1. Safe areas stay completely free of interactive controls and clip frame.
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
        if (r.top < 43.5) bad.push(`top intrusion (${Math.round(r.top)}): ${node.className}`);
        if (r.bottom > H - 33.5) bad.push(`bottom intrusion (${Math.round(r.bottom)} > ${H - 34}): ${node.className}`);
        if (r.left < 7.5) bad.push(`left intrusion (${Math.round(r.left)}): ${node.className}`);
        if (r.right > W - 7.5) bad.push(`right intrusion (${Math.round(r.right)} > ${W - 8}): ${node.className}`);
      }
      return bad;
    });
    assert.deepEqual(safeViolations, [], "safe areas kept free");

    // Reset safe areas before gesture checks.
    await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>(".te-ph")!;
      for (const prop of ["--ph-safe-top", "--ph-safe-bottom", "--ph-safe-left", "--ph-safe-right"]) el.style.removeProperty(prop);
    });
    await land(page);

    // 2. Dragging segmented bar seeks smoothly without scrolling the page.
    const mapBox = await page.$eval(".te-ph-map", (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top + r.height / 2, w: r.width };
    });
    await page.mouse.move(mapBox.x + mapBox.w * 0.2, mapBox.y);
    await page.mouse.down();
    await page.mouse.move(mapBox.x + mapBox.w * 0.6, mapBox.y, { steps: 4 });
    await page.mouse.up();
    await land(page);
    const afterScrub = await now();
    assert.ok(afterScrub.timeMs > afterScrub.model.transport.durationMs * 0.4, `scrubbed to ${afterScrub.timeMs}ms`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollTop + document.documentElement.scrollLeft), 0);

    // 3. Two-finger pinch inside timeline calls setZoom and prevents browser zoom; outside timeline also prevents browser zoom.
    const pinchResult = await page.evaluate(() => {
      const makeTouch = (target: EventTarget, id: number, x: number, y: number) =>
        new Touch({ identifier: id, target, clientX: x, clientY: y, pageX: x, pageY: y });
      const dispatchPinch = (el: Element, d1: number, d2: number) => {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const start = new TouchEvent("touchstart", {
          cancelable: true,
          bubbles: true,
          touches: [makeTouch(el, 1, cx - d1 / 2, cy), makeTouch(el, 2, cx + d1 / 2, cy)],
        });
        const move = new TouchEvent("touchmove", {
          cancelable: true,
          bubbles: true,
          touches: [makeTouch(el, 1, cx - d2 / 2, cy), makeTouch(el, 2, cx + d2 / 2, cy)],
        });
        const end = new TouchEvent("touchend", { cancelable: true, bubbles: true, touches: [] });
        const startCancelled = !el.dispatchEvent(start);
        const moveCancelled = !el.dispatchEvent(move);
        el.dispatchEvent(end);
        return { startCancelled, moveCancelled };
      };
      const tl = dispatchPinch(document.querySelector(".te-ph-tl-slot")!, 80, 160);
      const pv = dispatchPinch(document.querySelector(".te-ph-frame")!, 80, 160);
      return { tl, pv };
    });
    assert.deepEqual(pinchResult, {
      tl: { startCancelled: true, moveCancelled: true },
      pv: { startCancelled: true, moveCancelled: true },
    });
    assert.ok((await now()).model.view.zoom > 0.2, "pinch on timeline zoomed in");

    // 4. Hovering/focusing command buttons on phone never invokes commandPreview.point.
    await page.hover('[data-phone-command="caption-merge"]');
    await new Promise((resolve) => setTimeout(resolve, 180));
    assert.deepEqual(await calls("commandPreview.point"), [], "no commandPreview on phone");

    await close();
  });

  await harness.finish();
}

void run();
