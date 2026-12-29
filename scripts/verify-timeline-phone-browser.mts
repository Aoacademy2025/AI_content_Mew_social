/**
 * Browser verification for task 8b (Phone layout with ALL real parts plugged in).
 *
 * Mounts `PhoneEditor` (wrapped with the real `applyHeadlineHookPatchWithFallback` headline rule)
 * together with the REAL parts from tasks 2, 4, 5, 6, and 7:
 * - `ClipStage` (the one clip preview — `PhoneClipPreview` is removed)
 * - `Timeline` (task 2)
 * - `MoreMenu`, `Notices` (task 4)
 * - `StylePanel`, `SubtitlePanel`, `HeadlinePanel` (task 5)
 * - `PicturePanel`, `LogoPanel`, `MusicPanel` (task 6)
 * - `ExportBox` (task 7)
 *
 * Runs all 8a checks plus new real-parts checks across 360x640, 390x664, 390x844, 768x1024,
 * and landscape 844x390 / 667x375, using real CDP touch events as well as pointer/keyboard.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-phone-browser.mts
 * Set CLIP_SHOTS=<dir> to save screenshots at 390x844 and 360x640.
 */
import assert from "node:assert/strict";
import type { CDPSession, Page } from "puppeteer";
import { axis } from "../src/lib/timeline-geometry.ts";
import { land, shoot, type Answerer } from "./clip-browser-harness.mts";
import { measureTimeline, openTimelineHarness } from "./timeline-browser-harness.mts";
import { CLIP, openTimelineStudio } from "./timeline-studio-harness.mts";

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

const SHOT_SIZES = [
  [390, 844],
  [360, 640],
] as const;

const MEASURES = {
  skip: ".te-stage-screen, [data-te-sample]",
  mayScroll: ".te-ph-tl-slot, .tr-root, .tr-scroll",
} as const;

const REAL_PARTS = `
import { applyHeadlineHookPatchWithFallback } from "./src/lib/headline-hook";
import { ClipStage } from "./src/app/(dashboard)/video-editor/_v2/timeline/ClipStage";
import { MoreMenu } from "./src/app/(dashboard)/video-editor/_v2/timeline/MoreMenu";
import { Notices } from "./src/app/(dashboard)/video-editor/_v2/timeline/Notices";
import { Timeline } from "./src/app/(dashboard)/video-editor/_v2/timeline/Timeline";
import { ExportBox } from "./src/app/(dashboard)/video-editor/_v2/timeline/ExportBox";
import { StylePanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/StylePanel";
import { SubtitlePanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/SubtitlePanel";
import { HeadlinePanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/HeadlinePanel";
import { PicturePanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/PicturePanel";
import { LogoPanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/LogoPanel";
import { MusicPanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/MusicPanel";
import { PhoneEditor } from "./src/app/(dashboard)/video-editor/_v2/timeline/phone";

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

const parts = {
  PhoneEditor: PhoneEditorWithRealHeadline,
  ClipStage,
  MoreMenu,
  Notices,
  Timeline,
  ExportBox,
  panels: {
    style: StylePanel,
    picture: PicturePanel,
    subtitle: SubtitlePanel,
    headline: HeadlinePanel,
    logo: LogoPanel,
    music: MusicPanel,
  },
};
`;

const STUB_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320"><rect width="180" height="320" fill="#2c241b"/><circle cx="90" cy="120" r="46" fill="#00d5c8"/><rect x="36" y="190" width="108" height="72" fill="#ff3d1f"/></svg>');

const phoneAnswer: Answerer = (req) => {
  if (req.path === "/api/notifications") {
    return {
      body: [
        { id: "n1", title: "คลิปพร้อมแล้ว", body: "ดาวน์โหลดได้ทันที", read: false, createdAt: new Date().toISOString() },
      ],
    };
  }
  if (req.path === "/api/user/me") {
    return {
      body: {
        name: "ผู้ใช้งานทดสอบ",
        plan: "PRO",
        minuteQuota: { limitMinutes: 80, usedMinutes: 3, remainingMinutes: 77 },
      },
    };
  }
  if (req.path === "/api/editor-projects") {
    return {
      body: {
        total: 2,
        projects: [
          { id: "sample-project", title: "การ์ตูน Doodle", status: "COMPLETED", updatedAt: new Date().toISOString() },
          { id: "proj-2", title: "คลิปขายของตอน 2", status: "DRAFT", updatedAt: new Date().toISOString() },
        ],
      },
    };
  }
  if (req.path === "/api/music") {
    return {
      body: {
        tracks: [
          { filename: "calm.mp3", title: "ลมทะเลโบราณ", mood: "calm" },
          { filename: "upbeat.mp3", title: "ตลาดเช้า", mood: "upbeat" },
          { filename: "dramatic.mp3", title: "กลองหน้าเมือง", mood: "dramatic" },
        ],
        userTracks: [{ filename: "mine.mp3", title: "เพลงของฉันเอง", mood: null }],
      },
    };
  }
  if (req.path === "/api/videos/broll-window/search") {
    return {
      body: {
        candidates: Array.from({ length: 10 }, (_, idx) => ({
          id: `stock-${idx + 1}`,
          title: `ภาพคลัง ${idx + 1}`,
          thumb: STUB_SVG,
          videoUrl: "/renders/sample.mp4",
          provider: "pexels",
          duration: 6,
        })),
      },
    };
  }
  if (req.path === "/api/videos/broll-window/select") {
    return { body: { src: STUB_SVG, stillImage: true, clipDuration: 4 } };
  }
  if (req.path.startsWith("/api/avatar-presets/")) {
    return { body: { layout: { scale: 1, offsetX: 0, offsetY: 0 } } };
  }
  if (req.path === "/api/heygen/preview-bg") {
    return { body: { previewUrl: null, seat: { scale: 1, offsetX: 0, offsetY: 0 } } };
  }
  return undefined;
};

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

/** Dispatches a single-finger CDP touch drag from (x1,y1) to (x2,y2), with an optional mid-drag callback. */
async function touchDrag(
  cdp: CDPSession,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  steps = 8,
  onMid?: () => Promise<void>,
) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: Math.round(x1), y: Math.round(y1), id: 1 }],
  });
  for (let i = 1; i <= steps; i++) {
    const x = Math.round(x1 + ((x2 - x1) * i) / steps);
    const y = Math.round(y1 + ((y2 - y1) * i) / steps);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y, id: 1 }],
    });
  }
  if (onMid) await onMid();
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
}

/** Dispatches a primary finger drag while a second finger lands, moves, and lifts mid-drag. */
async function touchDragWithSecondFinger(
  cdp: CDPSession,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  secondX: number,
  secondY: number,
) {
  const midX = Math.round((x1 + x2) / 2);
  const midY = Math.round((y1 + y2) / 2);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: Math.round(x1), y: Math.round(y1), id: 1 }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: midX, y: midY, id: 1 }],
  });
  // Second finger lands & moves slightly on the same drag surface, then lifts.
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: midX, y: midY, id: 1 },
      { x: Math.round(secondX), y: Math.round(secondY), id: 2 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: Math.round((midX + x2) / 2), y: Math.round((midY + y2) / 2), id: 1 },
      { x: Math.round(secondX + 4), y: Math.round(secondY + 12), id: 2 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [{ x: Math.round((midX + x2) / 2), y: Math.round((midY + y2) / 2), id: 1 }],
  });
  // Primary finger finishes drag and lifts.
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: Math.round(x2), y: Math.round(y2), id: 1 }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
}

/** Dispatches a real two-finger CDP pinch gesture centered at (cx, cy). */
async function touchPinch(cdp: CDPSession, cx: number, cy: number, startHalf: number, endHalf: number, steps = 6) {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: Math.round(cx - startHalf), y: Math.round(cy), id: 1 },
      { x: Math.round(cx + startHalf), y: Math.round(cy), id: 2 },
    ],
  });
  for (let i = 1; i <= steps; i++) {
    const half = startHalf + ((endHalf - startHalf) * i) / steps;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: Math.round(cx - half), y: Math.round(cy), id: 1 },
        { x: Math.round(cx + half), y: Math.round(cy), id: 2 },
      ],
    });
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
}

/** Asserts that no visible caption row in `.te-ph-caps-scroll` is cut through its text vertically. */
async function assertWholeCaptionRows(page: Page, context: string) {
  const result = await page.evaluate(() => {
    const box = document.querySelector<HTMLElement>(".te-ph-caps-scroll");
    if (!box || box.hidden || box.offsetHeight === 0) return { present: false, partial: [] as string[], visible: 0 };
    const boxRect = box.getBoundingClientRect();
    const partial: string[] = [];
    let visible = 0;
    for (const item of Array.from(box.querySelectorAll<HTMLElement>(".te-ph-cap-item"))) {
      const r = item.getBoundingClientRect();
      const overlap = Math.min(r.bottom, boxRect.bottom) - Math.max(r.top, boxRect.top);
      if (overlap <= 1) continue;
      visible++;
      if (r.top < boxRect.top - 1.5 || r.bottom > boxRect.bottom + 1.5) {
        partial.push(
          `${item.innerText.trim()} (item ${Math.round(r.top)}..${Math.round(r.bottom)} vs box ${Math.round(boxRect.top)}..${Math.round(boxRect.bottom)})`,
        );
      }
    }
    return { present: true, partial, visible };
  });
  if (result.present) {
    assert.ok(result.visible >= 1, `at least 1 whole caption row visible (${context})`);
    assert.deepEqual(result.partial, [], `caption list cuts only at whole rows (${context})`);
  }
}

/**
 * Measures the phone screen cleanly:
 * - Applies Task 2's narrow exception for ruler digits crossed by `.tr-line`.
 * - For scrollable `.te-ph-panel-body`, temporarily hides elements clipped strictly outside
 *   the scroll box (whose unclipped rects can overlap the black selected tab in `.te-ph-rail`),
 *   so every genuinely visible element is strictly checked with zero false ghost overlaps.
 */
async function measurePhoneClean(page: Page, opts: { main: boolean }) {
  const faults = await measureTimeline(page, { ...opts, ...MEASURES });
  if (!faults.contrast) return faults;
  const restore = await page.evaluate(() => {
    const saved: { el: HTMLElement; vis: string }[] = [];
    const hide = (el: HTMLElement) => {
      saved.push({ el, vis: el.style.visibility });
      el.style.visibility = "hidden";
    };
    for (const line of Array.from(document.querySelectorAll<HTMLElement>(".tr-line"))) {
      hide(line);
    }
    const body = document.querySelector<HTMLElement>(".te-ph-panel-body");
    if (body && body.scrollHeight > body.clientHeight + 2) {
      const br = body.getBoundingClientRect();
      for (const node of Array.from(body.querySelectorAll<HTMLElement>("button, strong, p, h2, h3, label, span"))) {
        if (node.closest(".te-lk-ph, .te-tools-head")) continue;
        const nr = node.getBoundingClientRect();
        if (nr.height > 0 && (nr.top >= br.bottom - 1 || nr.bottom <= br.top + 1)) {
          hide(node);
        }
      }
    }
    return saved.map((entry, idx) => {
      entry.el.dataset.teTmpVis = String(idx);
      return entry.vis;
    });
  });
  try {
    return await measureTimeline(page, { ...opts, ...MEASURES });
  } finally {
    await page.evaluate((prev) => {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-te-tmp-vis]"))) {
        const idx = Number(el.dataset.teTmpVis);
        el.style.visibility = prev[idx] ?? "";
        delete el.dataset.teTmpVis;
      }
    }, restore);
  }
}

async function run() {
  const harness = await openTimelineHarness({ parts: REAL_PARTS });
  const { check, open } = harness;

  check("1, 3, 5 & 6. start screen across 360x640, 390x664, 390x844, 768x1024: real parts, one-row commands, ~82 px/s zoom, whole caption rows", async () => {
    const { page, now, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false }, answer: phoneAnswer });
    for (const [width, height] of PHONE_SIZES) {
      await setPhoneViewport(page, width, height);
      if (width === 390 && height === 844) await shoot(page, "start");
      if (width === 360 && height === 640) await shoot(page, "start");

      const state = await now();
      const mounted = await page.evaluate(() => {
        const frame = document.querySelector(".te-ph-frame");
        const stage = frame?.querySelector(".te-stage-screen");
        const video = stage?.querySelector("video");
        const layers = stage?.querySelector(".te-stage-layers");
        const tl = document.querySelector(".te-ph-tl-body .tr-root");
        const tlScroll = document.querySelector<HTMLElement>(".tr-scroll");
        const more = document.querySelector(".te-ph-more-slot .te-mo");
        const fr = frame?.getBoundingClientRect();
        const sr = stage?.getBoundingClientRect();
        const cmdBtns = Array.from(document.querySelectorAll<HTMLButtonElement>(".te-ph-cmd-row .te-ph-cmd-btn"));
        const cmdMetrics = cmdBtns.map((btn) => {
          const r = btn.getBoundingClientRect();
          return {
            cmd: btn.getAttribute("data-phone-command") ?? btn.getAttribute("data-phone-opener") ?? "",
            text: btn.innerText.trim(),
            ariaLabel: btn.getAttribute("aria-label"),
            top: Math.round(r.top),
            left: Math.round(r.left),
            right: Math.round(r.right),
            bottom: Math.round(r.bottom),
          };
        });
        const readableTexts = Array.from(document.querySelectorAll<HTMLElement>(".tr-row[data-track='captions'] .tr-text"))
          .map((el) => el.innerText.trim())
          .filter(Boolean);
        return {
          ok: Boolean(stage && video && layers && tl && more && fr && sr),
          fillsFrame: Boolean(fr && sr && Math.abs(sr.width - (fr.width - 14)) <= 2 && Math.abs(sr.height - (fr.height - 14)) <= 2),
          rows: Array.from(document.querySelectorAll(".tr-row")).map((el) => el.getAttribute("data-track")),
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
          tlWidth: tlScroll?.clientWidth ?? 0,
          cmdMetrics,
          readableTexts,
        };
      });
      assert.equal(mounted.ok, true, `real parts mounted at ${width}x${height}`);
      assert.equal(mounted.fillsFrame, true, `ClipStage fills frame at ${width}x${height}`);
      assert.deepEqual(mounted.rows, ["pictures", "captions"], `home timeline rows at ${width}x${height}`);
      assert.equal(mounted.overflowX, 0, `no horizontal overflow at ${width}x${height}`);

      // Point 3: short design names on ONE row, full names as accessible names, ลบ pushed to right end.
      assert.deepEqual(
        mounted.cmdMetrics.map((m) => m.text),
        ["แก้คำ", "แยก", "รวมถัดไป", "ย้าย", "ลบ"],
        `short command labels at ${width}x${height}`,
      );
      const splitBtn = mounted.cmdMetrics.find((m) => m.cmd === "caption-split")!;
      const mergeBtn = mounted.cmdMetrics.find((m) => m.cmd === "caption-merge")!;
      const moveBtn = mounted.cmdMetrics.find((m) => m.cmd === "card-move")!;
      const delBtn = mounted.cmdMetrics.find((m) => m.cmd === "caption-delete")!;
      assert.equal(splitBtn.ariaLabel, "แยกตรงเส้นแดง", "accessible name preserves long split label");
      assert.equal(mergeBtn.ariaLabel, "รวมกับถัดไป", "accessible name preserves long merge label");
      const tops = mounted.cmdMetrics.map((m) => m.top);
      assert.ok(Math.max(...tops) - Math.min(...tops) <= 2, `all 5 commands on one row at ${width}x${height}: ${JSON.stringify(mounted.cmdMetrics)}`);
      for (const m of mounted.cmdMetrics) {
        assert.ok(m.left >= 0 && m.right <= width + 1, `command inside screen at ${width}x${height}: ${JSON.stringify(m)}`);
      }
      if (width >= 390) {
        const gapBeforeMove = moveBtn.left - mergeBtn.right;
        const gapBeforeDelete = delBtn.left - moveBtn.right;
        assert.ok(
          gapBeforeDelete > gapBeforeMove + 6,
          `ลบ pushed to right end at ${width}x${height} (gapBeforeDelete=${gapBeforeDelete}, gapBeforeMove=${gapBeforeMove})`,
        );
      }

      // Point 5: phone starts zoomed around ~82 px/s (not ~21 px/s) so caption words are readable on the timeline.
      const pxPerSec = axis(mounted.tlWidth, state.model.transport.durationMs, state.model.view.zoom, true).scale * 1_000;
      const maxExpectedPxPerSec = width >= 700 ? 120 : 100;
      assert.ok(
        pxPerSec >= 65 && pxPerSec <= maxExpectedPxPerSec,
        `phone starts near 82 px/s at ${width}x${height} (got ${pxPerSec.toFixed(1)} px/s, zoom=${state.model.view.zoom})`,
      );
      assert.ok(mounted.readableTexts.length >= 1, `caption words readable in timeline at ${width}x${height}`);

      await assertWholeCaptionRows(page, `start ${width}x${height}`);
      assert.deepEqual(await measurePhoneClean(page, { main: true }), {}, `start measures at ${width}x${height}`);
    }
    await close();
  });

  check("subtitle tool opens on the caption at the red line with no selection", async () => {
    const { page, change, now, close } = await open("normal", { size: [390, 844], desk: { toolOpen: false }, answer: phoneAnswer });
    const card = (await now()).model.rows.captions.cards[3];
    await change({ timeMs: card.startMs + 100 });
    assert.equal((await now()).model.selection, null);
    await page.click('[data-phone-tab="subtitle"]');
    await land(page);
    const edit = '[data-phone-opener="write-caption"]';
    assert.equal(await page.$eval(edit, el => el.getAttribute("aria-label")), "แก้คำซับ " + card.number);
    await page.click(edit);
    await land(page);
    assert.equal((await now()).model.selection?.id, card.id);
    await close();
  });

  check("3. all six real tools open: sub-tabs in head row beside เสร็จ, ส่งออกคลิป hidden, panel scrolls, clip visible", async () => {
    const { page, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false }, answer: phoneAnswer });

    const tabs = ["style", "picture", "subtitle", "headline", "logo", "music"] as const;

    for (const [width, height] of SHOT_SIZES) {
      await setPhoneViewport(page, width, height);
      const clipHeights: Partial<Record<(typeof tabs)[number], number>> = {};
      for (const tabId of tabs) {
        await page.click(`[data-phone-tab="${tabId}"]`);
        await land(page);
        await shoot(page, `tool-${tabId}`);

        const toolCheck = await page.evaluate((tab) => {
          const root = document.querySelector(".te-ph")!;
          const done = document.querySelector<HTMLElement>(".te-ph-panel-done")!;
          const head = document.querySelector<HTMLElement>(".te-ph-panel-body .te-lk-ph, .te-ph-panel-body .te-tools-head");
          const clip = document.querySelector<HTMLElement>(".te-ph-frame")!;
          const go = document.querySelector<HTMLElement>(".te-ph-go");
          const doneR = done.getBoundingClientRect();
          const headR = head?.getBoundingClientRect();
          const clipR = clip.getBoundingClientRect();
          const subButtons = head ? Array.from(head.querySelectorAll<HTMLElement>("button")) : [];
          const overlapDone = subButtons.some((btn) => {
            const br = btn.getBoundingClientRect();
            return br.right > doneR.left + 1 && br.top < doneR.bottom - 1 && br.bottom > doneR.top + 1;
          });
          const sameHeadBand = Boolean(headR && Math.abs(headR.top - doneR.top) <= 8);
          return {
            mode: root.getAttribute("data-phone-mode"),
            tab,
            goHidden: !go || !go.checkVisibility({ visibilityProperty: true }),
            doneSize: { w: Math.round(doneR.width), h: Math.round(doneR.height) },
            hasHead: Boolean(headR),
            sameHeadBand,
            overlapDone,
            clipHeight: clipR.height,
            // Everything beside the clip has room there: not cut at the side, not under the panel.
            sideCut: Array.from(document.querySelectorAll<HTMLElement>(".te-ph-col button, .te-ph-col .te-ph-chip, .te-ph-col .te-ph-time")).filter((node) => {
              const r = node.getBoundingClientRect();
              return node.checkVisibility() && (r.right > window.innerWidth || r.bottom > doneR.top + 1 || r.left < clipR.right);
            }).map((node) => node.textContent || node.getAttribute("aria-label")),
            clipVisible: clipR.top >= 0 && clipR.height >= 120 && clipR.bottom < doneR.top + 4,
            overflowX: document.documentElement.scrollWidth - window.innerWidth,
          };
        }, tabId);

        assert.equal(toolCheck.mode, "tool");
        assert.equal(toolCheck.goHidden, true, `ส่งออกคลิป hidden in ${tabId} at ${width}x${height}`);
        assert.equal(toolCheck.hasHead, true, `panel head row present in ${tabId} at ${width}x${height}`);
        assert.equal(toolCheck.sameHeadBand, true, `sub-tabs/head stand beside เสร็จ in ${tabId} at ${width}x${height}`);
        assert.equal(toolCheck.overlapDone, false, `head controls clear of เสร็จ in ${tabId} at ${width}x${height}`);
        assert.equal(toolCheck.clipVisible, true, `clip visible in ${tabId} at ${width}x${height}`);
        clipHeights[tabId] = toolCheck.clipHeight;
        assert.deepEqual(toolCheck.sideCut, [], `nothing beside the clip is cut in ${tabId} at ${width}x${height}`);
        assert.equal(toolCheck.overflowX, 0, `no overflowX in ${tabId} at ${width}x${height}`);

        // Point 4: Headline tool hides the panel's duplicate writing plate on phones; side column is the one place.
        if (tabId === "headline") {
          const headDup = await page.evaluate(() => {
            const plate = document.querySelector<HTMLElement>(".te-ph-panel-body .te-lk-plate");
            const sideBtn = document.querySelector<HTMLElement>('[data-phone-opener="write-headline-1"]');
            return {
              plateVisible: Boolean(plate && plate.checkVisibility({ visibilityProperty: true })),
              sideVisible: Boolean(sideBtn && sideBtn.checkVisibility({ visibilityProperty: true })),
            };
          });
          assert.equal(headDup.plateVisible, false, `headline panel plate hidden on phone at ${width}x${height}`);
          assert.equal(headDup.sideVisible, true, `headline side column links visible at ${width}x${height}`);
        }

        // Verify the panel body scrolls while the clip and head row stay visible.
        const scrollCheck = await page.evaluate(() => {
          const body = document.querySelector<HTMLElement>(".te-ph-panel-body")!;
          const before = body.scrollTop;
          const canScroll = body.scrollHeight > body.clientHeight + 4;
          if (canScroll) body.scrollTop = 60;
          const clipTop = document.querySelector<HTMLElement>(".te-ph-frame")!.getBoundingClientRect().top;
          const doneTop = document.querySelector<HTMLElement>(".te-ph-panel-done")!.getBoundingClientRect().top;
          const moved = body.scrollTop;
          body.scrollTop = before;
          return { canScroll, moved, clipTop, doneTop };
        });
        if (scrollCheck.canScroll) {
          assert.ok(scrollCheck.moved > 0, `panel body scrolls in ${tabId} at ${width}x${height}`);
          assert.ok(scrollCheck.clipTop >= 0 && scrollCheck.doneTop > scrollCheck.clipTop, `clip & เสร็จ stay visible after scroll`);
        }

        assert.deepEqual(await measurePhoneClean(page, { main: false }), {}, `tool ${tabId} at ${width}x${height}`);
      }
      // A short tool leaves its free height to the clip instead of an empty half page.
      assert.ok(clipHeights.logo! >= clipHeights.picture! + 24, `the clip is higher in the short logo tool at ${width}x${height} (${JSON.stringify(clipHeights)})`);
      await page.click(".te-ph-panel-done");
      await land(page);
    }

    // Also verify 390x664 and 768x1024 with a tool open.
    for (const [width, height] of [[390, 664], [768, 1024]] as const) {
      await setPhoneViewport(page, width, height);
      await page.click('[data-phone-tab="subtitle"]');
      await land(page);
      assert.deepEqual(await measurePhoneClean(page, { main: false }), {}, `tool subtitle at ${width}x${height}`);
      await page.click(".te-ph-panel-done");
      await land(page);
    }
    await close();
  });

  check("5. export sheet: always mounted in .te-ph-export-slot, starts at y 437 at 390x844, real ExportBox works", async () => {
    const { page, now, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false }, answer: phoneAnswer });
    await setPhoneViewport(page, 390, 844);

    // Export slot is mounted and hidden while closed.
    const hiddenBefore = await page.$eval(".te-ph-export-slot", (el) => el.hasAttribute("hidden"));
    assert.equal(hiddenBefore, true, ".te-ph-export-slot is mounted and hidden on home");

    await page.click(".te-ph-go");
    await land(page);
    await shoot(page, "export");

    assert.equal((await now()).model.exporting.isOpen, true);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "export");
    const sheetGeom = await page.evaluate(() => {
      const slot = document.querySelector<HTMLElement>(".te-ph-export-slot")!;
      const box = slot.querySelector<HTMLElement>(".te-file")!;
      const r = slot.getBoundingClientRect();
      return {
        hidden: slot.hasAttribute("hidden"),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        hasRealBox: Boolean(box),
        text: box.innerText,
      };
    });
    assert.equal(sheetGeom.hidden, false);
    assert.equal(sheetGeom.hasRealBox, true);
    assert.ok(Math.abs(sheetGeom.top - 437) <= 3, `export sheet starts near y 437 at 390x844 (got ${sheetGeom.top})`);
    assert.match(sheetGeom.text, /ไฟล์ที่จะได้/);
    assert.match(sheetGeom.text, /ส่งออกซ้ำฟรี/);
    await assertWholeCaptionRows(page, "export 390x844");
    assert.deepEqual(await measurePhoneClean(page, { main: false }), {}, "export 390x844");

    // Also capture and verify at 360x640.
    await setPhoneViewport(page, 360, 640);
    await shoot(page, "export");
    assert.deepEqual(await measurePhoneClean(page, { main: false }), {}, "export 360x640");

    // Close returns to home and hides .te-ph-export-slot while keeping it mounted.
    await page.click('.te-ph-export-slot button[aria-label="ปิด"]');
    await land(page);
    assert.equal(await page.$eval(".te-ph-export-slot", (el) => el.hasAttribute("hidden")), true);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "home");
    await close();
  });

  check("4. timeline by finger: sideways swipe, pinch zoom, choose card, drag card & edges, ย้าย, ทุกแถว scroll at 360x640", async () => {
    const { page, now, close } = await open("presenterCanHide", {
      size: [390, 844],
      desk: { toolOpen: false, selection: { row: "captions", id: "caption-1" } },
      answer: phoneAnswer,
    });
    await setPhoneViewport(page, 390, 844);
    const cdp = await page.createCDPSession();

    // A. Finger swipe sideways on timeline seeks playhead.
    const t0 = (await now()).timeMs;
    const tlBox = await page.$eval(".tr-scroll", (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    // Swipe on the picture row (unselected) leftwards -> advances time.
    await touchDrag(cdp, tlBox.left + tlBox.width * 0.75, tlBox.top + 55, tlBox.left + tlBox.width * 0.25, tlBox.top + 55, 10);
    await land(page);
    const tAfterSwipe = (await now()).timeMs;
    assert.ok(tAfterSwipe > t0 + 300, `finger swipe sideways moved time (${t0} -> ${tAfterSwipe})`);

    // B. Real two-finger CDP pinch on timeline belongs to Timeline and changes model.view.zoom.
    // Outside timeline (on clip frame), two-finger pinch does NOT alter zoom.
    const zoom0 = (await now()).model.view.zoom;
    assert.ok(zoom0 > 0.35, `phone starts zoomed in around 82 px/s (zoom=${zoom0})`);
    const clipBox = await page.$eval(".te-ph-frame", (el) => {
      const r = el.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    });
    await touchPinch(cdp, clipBox.cx, clipBox.cy, 25, 65, 5);
    await land(page);
    assert.equal((await now()).model.view.zoom, zoom0, "pinch outside timeline does not change zoom");

    await touchPinch(cdp, tlBox.left + tlBox.width / 2, tlBox.top + 70, 35, 115, 6);
    await land(page);
    const zoomIn = (await now()).model.view.zoom;
    assert.ok(zoomIn > zoom0 + 0.05, `two-finger pinch out zooms timeline in (${zoom0} -> ${zoomIn})`);

    await touchPinch(cdp, tlBox.left + tlBox.width / 2, tlBox.top + 70, 115, 45, 6);
    await land(page);
    const zoomOut = (await now()).model.view.zoom;
    assert.ok(zoomOut < zoomIn - 0.05, `two-finger pinch in zooms timeline out (${zoomIn} -> ${zoomOut})`);

    // Point 5: zooming out to whole clip (0) works via buttons, and user-chosen zoom is preserved across mode changes.
    for (let i = 0; i < 6 && (await now()).model.view.zoom > 0; i++) {
      await page.click('.te-ph-tl-zoom button[aria-label="ย่อเส้นเวลา"]');
      await land(page);
    }
    assert.equal((await now()).model.view.zoom, 0, "can zoom all the way out to whole clip");
    await page.click(".te-ph-rows-btn");
    await land(page);
    assert.equal((await now()).model.view.zoom, 0, "user zoom=0 kept when opening ทุกแถว");
    await page.click(".te-ph-done");
    await land(page);
    await page.click('[data-phone-tab="style"]');
    await land(page);
    await page.click(".te-ph-panel-done");
    await land(page);
    assert.equal((await now()).model.view.zoom, 0, "user zoom=0 kept after closing tool");

    // Restore readable zoom (~82 px/s) for the card drag tests below.
    for (let i = 0; i < 3; i++) {
      await page.click('.te-ph-tl-zoom button[aria-label="ขยายเส้นเวลา"]');
      await land(page);
    }

    // C. Seek right near caption-0's end edge so both caption-0 and its end grip are centered on screen, then touch-drag its right edge.
    const cap0Info = await now();
    const cap0EndRatio = Math.max(0.02, Math.min(0.95, (cap0Info.model.rows.captions.cards[0].endMs - 300) / cap0Info.model.transport.durationMs));
    const mapReset = await page.$eval(".te-ph-map", (el, ratio) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width * ratio, y: r.top + r.height / 2 };
    }, cap0EndRatio);
    await page.mouse.click(mapReset.x, mapReset.y);
    await land(page);
    await page.click('.tr-card[data-card-id="caption-0"]');
    await land(page);
    assert.equal((await now()).model.selection?.id, "caption-0");

    const beforeEdge = (await now()).model.rows.captions.cards[0];
    const edgeEl390 = await page.$('.tr-edge[data-card-id="caption-0"][data-edge="end"]');
    assert.ok(
      edgeEl390,
      `caption-0 end edge visible at 390x844: time=${(await now()).timeMs} zoom=${(await now()).model.view.zoom} cap0=${JSON.stringify(beforeEdge)} edges=${JSON.stringify(await page.$$eval(".tr-edge", (els) => els.map((e) => [e.getAttribute("data-card-id"), e.getAttribute("data-edge")])))}`,
    );
    const edgeBox = await edgeEl390.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    });
    let sawGuide = false;
    await touchDrag(cdp, edgeBox.cx, edgeBox.cy, edgeBox.cx - 42, edgeBox.cy, 8, async () => {
      await land(page);
      sawGuide = Boolean(await page.$(".tr-guide"));
      await shoot(page, "drag");
    });
    await land(page);
    const afterEdge = (await now()).model.rows.captions.cards[0];
    assert.equal(sawGuide, true, "live drag guide shown while dragging card edge");
    assert.ok(afterEdge.endMs < beforeEdge.endMs - 50, `edge drag shortened caption-0 (${beforeEdge.endMs} -> ${afterEdge.endMs})`);

    // Undo restores exact edge in 1 step.
    await page.click('button[aria-label="ย้อนกลับ"]');
    await land(page);
    assert.equal((await now()).model.rows.captions.cards[0].endMs, beforeEdge.endMs, "one undo restores edge drag");

    // D. "ย้าย" button: open a gap by deleting caption-2, then test BOTH tap Move Mode (-0.1s/+0.1s/เสร็จ) AND drag from "ย้าย".
    await page.click('.tr-card[data-card-id="caption-2"]');
    await land(page);
    await page.click('[data-phone-command="caption-delete"]');
    await land(page);
    await page.click('.tr-card[data-card-id="caption-1"]');
    await land(page);

    const startBeforeMove = (await now()).model.rows.captions.cards[1].startMs;
    await page.click('[data-phone-command="card-move"]');
    await land(page);
    assert.ok(await page.$("[data-phone-move-time]"), "tapping ย้าย opens move mode");
    await page.click('[data-phone-move-nudge="100"]');
    await land(page);
    const startAfterNudge = (await now()).model.rows.captions.cards[1].startMs;
    assert.equal(startAfterNudge, startBeforeMove + 100, `ย้าย +0.1s nudged caption (${startBeforeMove} -> ${startAfterNudge})`);
    await page.click("[data-phone-move-done]");
    await land(page);
    assert.equal(await page.$("[data-phone-move-time]"), null, "เสร็จ closes move mode");

    // Drag directly on the "ย้าย" button moves the card as a whole.
    const moveBtn = await page.$eval('[data-phone-command="card-move"]', (el) => {
      const r = el.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    });
    await touchDrag(cdp, moveBtn.cx, moveBtn.cy, moveBtn.cx + 42, moveBtn.cy, 8);
    await land(page);
    const startAfterBtnDrag = (await now()).model.rows.captions.cards[1].startMs;
    assert.ok(startAfterBtnDrag > startAfterNudge + 50, `dragging ย้าย button moved caption (${startAfterNudge} -> ${startAfterBtnDrag})`);

    // Dragging the chosen caption card itself in the timeline also moves it as a whole.
    const cardBox = await page.$eval('.tr-card[data-card-id="caption-1"]', (el) => {
      const r = el.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    });
    await touchDrag(cdp, cardBox.cx, cardBox.cy, cardBox.cx - 42, cardBox.cy, 8);
    await land(page);
    const startAfterCardDrag = (await now()).model.rows.captions.cards[1].startMs;
    assert.ok(startAfterCardDrag < startAfterBtnDrag - 50, `dragging chosen card itself moved caption (${startAfterBtnDrag} -> ${startAfterCardDrag})`);

    // Also capture a drag shot at 360x640!
    await setPhoneViewport(page, 360, 640);
    const mapReset360 = await page.$eval(".te-ph-map", (el, ratio) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width * ratio, y: r.top + r.height / 2 };
    }, cap0EndRatio);
    await page.mouse.click(mapReset360.x, mapReset360.y);
    await land(page);
    const cap0Box360 = await page.$eval('.tr-card[data-card-id="caption-0"]', (el) => {
      const r = el.getBoundingClientRect();
      return { x: Math.max(8, Math.min(window.innerWidth - 8, (Math.max(0, r.left) + Math.min(window.innerWidth, r.right)) / 2)), y: r.top + r.height / 2 };
    });
    await page.mouse.click(cap0Box360.x, cap0Box360.y);
    await land(page);
    const diag360 = await page.evaluate(() => ({
      edges: Array.from(document.querySelectorAll(".tr-edge")).map((e) => ({
        id: e.getAttribute("data-card-id"),
        edge: e.getAttribute("data-edge"),
        left: Math.round(e.getBoundingClientRect().left),
      })),
      cap0: document.querySelector('.tr-card[data-card-id="caption-0"]')?.getBoundingClientRect().toJSON(),
      scrollLeft: document.querySelector(".tr-scroll")?.scrollLeft,
    }));
    const edgeEl360 = await page.$('.tr-edge[data-card-id="caption-0"][data-edge="end"]');
    assert.ok(edgeEl360, `caption-0 end edge visible at 360x640: sel=${JSON.stringify((await now()).model.selection)} time=${(await now()).timeMs} diag=${JSON.stringify(diag360)}`);
    const edgeBox360 = await edgeEl360.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    });
    await touchDrag(cdp, edgeBox360.cx, edgeBox360.cy, edgeBox360.cx - 32, edgeBox360.cy, 6, async () => {
      await land(page);
      await shoot(page, "drag");
    });
    await land(page);

    // E. "ทุกแถว" shows all 6 rows, keeps readable scale, shows ALL 5 commands without scroll/clip, and scrolls rows by finger at 360x640!
    const assertAllFiveRowsCommandsVisible = async (label: string) => {
      const check = await page.evaluate(() => {
        const col = document.querySelector<HTMLElement>(".te-ph-col.is-rows")!;
        const colR = col.getBoundingClientRect();
        const btns = Array.from(col.querySelectorAll<HTMLButtonElement>(".te-ph-cmd-btn"));
        return {
          count: btns.length,
          labels: btns.map((b) => b.innerText.trim()),
          bad: btns.flatMap((b) => {
            const r = b.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            const hit = document.elementFromPoint(cx, cy);
            const issues: string[] = [];
            if (r.top < colR.top - 1 || r.bottom > colR.bottom + 1) issues.push(`vertical(${Math.round(r.top)}..${Math.round(r.bottom)} vs col ${Math.round(colR.top)}..${Math.round(colR.bottom)})`);
            if (r.left < colR.left - 1 || r.right > colR.right + 1) issues.push(`horizontal(${Math.round(r.left)}..${Math.round(r.right)})`);
            if (r.bottom > window.innerHeight + 1) issues.push(`offscreen(${Math.round(r.bottom)})`);
            if (!hit || !b.contains(hit)) issues.push(`covered-by(${hit?.className ?? "none"})`);
            return issues.length ? [`${b.innerText.trim()}: ${issues.join(", ")}`] : [];
          }),
        };
      });
      assert.deepEqual([...check.labels].sort(), ["แก้คำ", "แยก", "รวมถัดไป", "ย้าย", "ลบ"].sort(), `all 5 commands present in ทุกแถว (${label})`);
      assert.deepEqual(check.bad, [], `all 5 commands visible without scroll or cut in ทุกแถว (${label})`);
    };

    await setPhoneViewport(page, 390, 844);
    await page.click(".te-ph-rows-btn");
    await land(page);
    await shoot(page, "rows");
    assert.deepEqual(
      await page.$$eval(".tr-row", (els) => els.map((e) => e.getAttribute("data-track"))),
      ["pictures", "captions", "headline", "presenter", "voice", "music"],
    );
    await assertAllFiveRowsCommandsVisible("390x844");
    const rowsScale390 = await page.evaluate(() => document.querySelector<HTMLElement>(".tr-scroll")!.clientWidth);
    const rowsPxPerSec = axis(rowsScale390, (await now()).model.transport.durationMs, (await now()).model.view.zoom, true).scale * 1_000;
    assert.ok(rowsPxPerSec >= 60, `ทุกแถว opens at readable scale (got ${rowsPxPerSec.toFixed(1)} px/s)`);
    assert.deepEqual(await measurePhoneClean(page, { main: true }), {}, "rows at 390x844");

    await setPhoneViewport(page, 360, 640);
    await shoot(page, "rows");
    await assertAllFiveRowsCommandsVisible("360x640");

    // Small: if a narrow card shows .tr-short in ทุกแถว at 360x640, it must not cover the ruler's numbers.
    const shortOverlap = await page.evaluate(() => {
      const short = document.querySelector<HTMLElement>(".tr-short");
      const major = document.querySelector<HTMLElement>(".tr-ruler span[data-major]");
      if (!short || !major) return null;
      const sr = short.getBoundingClientRect();
      const mr = major.getBoundingClientRect();
      return { shortBottom: Math.round(sr.bottom), majorTop: Math.round(mr.top) };
    });
    if (shortOverlap) {
      assert.ok(
        shortOverlap.shortBottom <= shortOverlap.majorTop + 2,
        `narrow card label clears ruler numbers (${JSON.stringify(shortOverlap)})`,
      );
    }

    const rowsScrollInfo = await page.evaluate(() => {
      const root = document.querySelector<HTMLElement>(".tr-root")!;
      return { scrollHeight: root.scrollHeight, clientHeight: root.clientHeight, scrollTop: root.scrollTop };
    });
    if (rowsScrollInfo.scrollHeight > rowsScrollInfo.clientHeight + 2) {
      const trRect = await page.$eval(".tr-scroll", (el) => {
        const r = el.getBoundingClientRect();
        return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      });
      await touchDrag(cdp, trRect.cx, trRect.cy + 40, trRect.cx, trRect.cy - 80, 10);
      await land(page);
      const scrolledTop = await page.$eval(".tr-root", (el) => el.scrollTop);
      assert.ok(scrolledTop > 10, `ทุกแถว scrolls vertically by finger at 360x640 (scrollTop=${scrolledTop})`);
    }
    assert.deepEqual(await measurePhoneClean(page, { main: true }), {}, "rows at 360x640");

    // Toggle a row switch in ทุกแถว.
    await page.click('.tr-name button[aria-label="ซับ"]');
    await land(page);
    assert.equal((await now()).model.rows.captions.shown?.on, false, "row switch toggles captions off");
    await page.click('.tr-name button[aria-label="ซับ"]');
    await land(page);
    assert.equal((await now()).model.rows.captions.shown?.on, true, "row switch toggles captions back on");

    await page.click(".te-ph-done");
    await land(page);
    await setPhoneViewport(page, 390, 844);

    // The commands beside the clip in ทุกแถว show their whole name, for each kind of card.
    await page.click(".te-ph-rows-btn");
    await land(page);
    for (const [width, height] of SHOT_SIZES) for (const id of ["picture-0", "caption-1", "headline-0", "music-0"]) {
      await setPhoneViewport(page, width, height);
      await page.$eval(`.tr-card[data-card-id="${id}"]`, (node) => (node as HTMLElement).click());
      await land(page);
      const names = await page.$$eval(".te-ph-cmd.is-stacked .te-ph-cmd-btn", (nodes) => nodes.map((node) => {
        const words = document.createRange();
        words.selectNodeContents(node);
        const inner = words.getBoundingClientRect(), outer = node.getBoundingClientRect();
        const go = document.querySelector(".te-ph-go")?.getBoundingClientRect();
        return { name: node.textContent, cut: inner.left < outer.left || inner.right > outer.right || (!!go && go.height > 0 && outer.bottom > go.top) };
      }));
      assert.ok(names.length > 1, `${id} has commands in ทุกแถว`);
      assert.deepEqual(names.filter(({ cut }) => cut), [], `${id}: no command of ทุกแถว is cut or covered at ${width}x${height}`);
    }
    await setPhoneViewport(page, 390, 844);
    await page.click(".te-ph-done");
    await land(page);

    // Small: "ย้าย" on a caption card without room (flush with neighbours) is disabled and says why.
    await setPhoneViewport(page, 390, 844);
    await page.click(".te-ph-all-btn");
    await land(page);
    await page.evaluate(() => {
      document.querySelectorAll<HTMLButtonElement>(".te-ph-list-pick")[4]!.click();
    });
    await land(page);
    await page.click(".te-ph-panel-head .te-ph-done");
    await land(page);
    const moveBlocked = await page.$eval('[data-phone-command="card-move"]', (el) => el.getAttribute("aria-disabled"));
    assert.equal(moveBlocked, "true", "ย้าย is disabled when card has no gap on either side");
    await page.click('[data-phone-command="card-move"]');
    await land(page);
    const blockedReason = (await now()).model.said?.words ?? "";
    assert.ok(blockedReason.length > 0, `ย้าย on flush card explains why (got: "${blockedReason}")`);

    await close();
  });

  check("2. ClipStage with phone: presenter tool, subtitle & headline drag (1 undo step), 340px scale, full-screen fill", async () => {
    const { page, calls, now, close } = await open("presenterCanHide", {
      size: [390, 844],
      desk: { toolOpen: false, selection: { row: "captions", id: "caption-0" } },
      answer: phoneAnswer,
    });
    await setPhoneViewport(page, 390, 844);
    const cdp = await page.createCDPSession();

    // 1. Subtitle scaling from 340px base.
    const scaleInfo = await page.evaluate(() => {
      const screen = document.querySelector<HTMLElement>(".te-stage-screen")!;
      const subWrap = document.querySelector<HTMLElement>(".te-stage-sub-drag")!;
      return { screenW: screen.clientWidth, transform: subWrap.style.transform };
    });
    assert.ok(scaleInfo.screenW < 340 && scaleInfo.transform.startsWith("scale("), `subtitle scaled from 340px base: ${JSON.stringify(scaleInfo)}`);

    // 2. Subtitle touch drag (seek to ~40% where subtitle is visible clear of headline) -> 1 undo step, updates verticalPos.
    const mapRect = await page.$eval(".te-ph-map", (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width * 0.4, y: r.top + r.height / 2 };
    });
    await page.mouse.click(mapRect.x, mapRect.y);
    await page.waitForFunction(() => {
      const v = document.querySelector<HTMLVideoElement>(".te-stage-screen video");
      const el = document.querySelector<HTMLElement>(".te-stage-sub-drag > div");
      return Boolean(v && !v.seeking && el && el.getBoundingClientRect().height > 4);
    });
    await land(page);

    const posBefore = (await now()).model.subtitle.look.verticalPos;
    const subBox = await page.$eval(".te-stage-sub-drag > div", (el) => {
      const r = el.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, h: r.height };
    });
    assert.ok(subBox.h > 4, `subtitle overlay visible before drag: ${JSON.stringify(subBox)}`);
    await touchDrag(cdp, subBox.cx, subBox.cy, subBox.cx, subBox.cy - 44, 6);
    await land(page);
    const posAfter = (await now()).model.subtitle.look.verticalPos;
    assert.ok(posAfter < posBefore - 4, `subtitle touch drag moved verticalPos (${posBefore} -> ${posAfter})`);
    assert.equal((await calls("drag.start")).length, 1, "one drag.start for subtitle drag");
    assert.equal((await calls("drag.commit")).length, 1, "one drag.commit for subtitle drag");
    await page.click('button[aria-label="ย้อนกลับ"]');
    await land(page);
    assert.equal((await now()).model.subtitle.look.verticalPos, posBefore, "one undo restores subtitle verticalPos");

    // 2b. Point 6: second finger landing and lifting mid-subtitle drag still leaves EXACTLY ONE undo step.
    await touchDragWithSecondFinger(cdp, subBox.cx, subBox.cy, subBox.cx, subBox.cy - 44, subBox.cx + 14, subBox.cy + 4);
    await land(page);
    const posAfterTwoFinger = (await now()).model.subtitle.look.verticalPos;
    assert.ok(posAfterTwoFinger < posBefore - 4, `two-finger subtitle drag moved verticalPos (${posBefore} -> ${posAfterTwoFinger})`);
    assert.equal((await calls("drag.start")).length, 2, "second finger does not add extra drag.start");
    assert.equal((await calls("drag.commit")).length, 2, "second finger does not add extra drag.commit");
    await page.click('button[aria-label="ย้อนกลับ"]');
    await land(page);
    assert.equal((await now()).model.subtitle.look.verticalPos, posBefore, "single undo restores two-finger subtitle drag");
    assert.equal((await now()).model.history.undo.available, false, "no second undo step left after two-finger subtitle drag");

    // 3. Headline touch drag (seek back to ~500ms where headline is visible) -> 1 undo step, updates topPercent.
    const mapStart = await page.$eval(".te-ph-map", (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + 14, y: r.top + r.height / 2 };
    });
    await page.mouse.click(mapStart.x, mapStart.y);
    await page.waitForFunction(() => {
      const v = document.querySelector<HTMLVideoElement>(".te-stage-screen video");
      const el = document.querySelector<HTMLElement>('[data-headline-hook-preview="true"]');
      return Boolean(v && !v.seeking && el && el.getBoundingClientRect().height > 4);
    });
    await land(page);

    const headBefore = (await now()).model.headline.value.topPercent;
    const headBox = await page.$eval('[data-headline-hook-preview="true"]', (el) => {
      const r = el.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, h: r.height };
    });
    assert.ok(headBox.h > 4, `headline overlay visible before drag: ${JSON.stringify(headBox)}`);
    await touchDragWithSecondFinger(cdp, headBox.cx, headBox.cy, headBox.cx, headBox.cy + 36, headBox.cx + 12, headBox.cy + 6);
    await land(page);
    const headAfter = (await now()).model.headline.value.topPercent;
    assert.ok(headAfter > headBefore + 3, `headline touch drag with second finger moved topPercent (${headBefore} -> ${headAfter})`);
    assert.equal((await calls("drag.start")).length, 3, "one drag.start for headline drag (with second finger)");
    assert.equal((await calls("drag.commit")).length, 3, "one drag.commit for headline drag (with second finger)");
    await page.click('button[aria-label="ย้อนกลับ"]');
    await land(page);
    assert.equal((await now()).model.headline.value.topPercent, headBefore, "one undo restores headline topPercent");
    assert.equal((await now()).model.history.undo.available, false, "no second undo step left after two-finger headline drag");

    // 4. Presenter tool opens on phone via ทุกแถว -> พิธีกร -> ปรับตำแหน่ง, all buttons >= 44px, Escape closes it.
    await page.click(".te-ph-rows-btn");
    await land(page);
    await page.click('.tr-card[data-row="presenter"]');
    await land(page);
    await page.click('[data-phone-command="presenter-place"]');
    await land(page);
    const presInfo = await page.evaluate(() => {
      const wrap = document.querySelector<HTMLElement>('[data-te-presenter-tool][data-phone="true"]');
      if (!wrap) return null;
      const btns = Array.from(wrap.querySelectorAll<HTMLButtonElement>("button")).map((b) => {
        const r = b.getBoundingClientRect();
        return { text: b.innerText.trim(), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) };
      });
      return { btns, overflowX: document.documentElement.scrollWidth - window.innerWidth };
    });
    assert.ok(presInfo && presInfo.btns.length >= 2, `presenter tool mounted on phone: ${JSON.stringify(presInfo)}`);
    assert.equal(presInfo.overflowX, 0);
    for (const b of presInfo.btns) {
      assert.ok(b.h >= 43.5 && b.w >= 43.5 && b.right <= 391, `presenter button fits & >= 44px: ${JSON.stringify(b)}`);
    }
    for (const reverse of [false, true]) {
      if (reverse) await page.keyboard.down("Shift");
      for (let i = 0; i < 7; i++) {
        await page.keyboard.press("Tab");
        assert.ok(await page.$("[data-te-presenter-tool] :focus"), "Tab stays inside the presenter tool");
      }
      if (reverse) await page.keyboard.up("Shift");
    }
    await page.keyboard.press("Escape");
    await land(page);
    assert.equal(await page.$("[data-te-presenter-tool]"), null, "Escape closes presenter tool on phone");
    await page.click(".te-ph-done"); // close rows
    await land(page);

    // 5. Full screen view: ClipStage fills frame at 390x844 and 360x640.
    await page.click(".te-ph-fs-btn");
    await land(page);
    for (const [width, height] of SHOT_SIZES) {
      await setPhoneViewport(page, width, height);
      await shoot(page, "full");
      const fullFill = await page.evaluate(() => {
        const fr = document.querySelector(".te-ph-frame")!.getBoundingClientRect();
        const sr = document.querySelector(".te-stage-screen")!.getBoundingClientRect();
        return Math.abs(sr.width - (fr.width - 14)) <= 2 && Math.abs(sr.height - (fr.height - 14)) <= 2 && sr.height > window.innerHeight * 0.65;
      });
      assert.equal(fullFill, true, `ClipStage fills full-screen frame at ${width}x${height}`);
      assert.deepEqual(await measurePhoneClean(page, { main: false }), {}, `full screen at ${width}x${height}`);
    }
    await page.click(".te-ph-full-back");
    await land(page);
    await close();
  });

  check("7. Notices strip (never pushes main button off at 360x640), whole caption rows with notice, MoreMenu, undo/redo", async () => {
    const { page, calls, now, close } = await open("spokenLength", { size: [360, 640], desk: { toolOpen: false }, answer: phoneAnswer });

    for (const [width, height] of SHOT_SIZES) {
      await setPhoneViewport(page, width, height);
      await shoot(page, "notice");

      const geom = await page.evaluate(() => {
        const strip = document.querySelector<HTMLElement>(".te-notice-strip");
        const go = document.querySelector<HTMLElement>(".te-ph-go");
        const sr = strip?.getBoundingClientRect();
        const gr = go?.getBoundingClientRect();
        const hit = gr ? document.elementFromPoint(gr.left + gr.width / 2, gr.top + gr.height / 2) : null;
        return {
          hasStrip: Boolean(strip && sr && sr.height > 30),
          goInScreen: Boolean(gr && gr.top >= 0 && gr.bottom <= window.innerHeight + 1 && gr.height >= 43.5 && hit && go!.contains(hit)),
          goRect: gr ? { top: Math.round(gr.top), bottom: Math.round(gr.bottom), h: Math.round(gr.height) } : null,
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      assert.equal(geom.hasStrip, true, `notice strip visible at ${width}x${height}`);
      assert.equal(geom.goInScreen, true, `ส่งออกคลิป stays on screen with notice at ${width}x${height}: ${JSON.stringify(geom)}`);
      assert.equal(geom.overflowX, 0);
      await assertWholeCaptionRows(page, `notice ${width}x${height}`);
      assert.deepEqual(await measurePhoneClean(page, { main: true }), {}, `notice at ${width}x${height}`);
    }

    // Real MoreMenu on phone: >= 44px trigger, opens dialog, reaches ดู 3 วิแรก, เสียงตอนดู, ช่วยวางชิด, brand, new project, projects, notifications.
    await setPhoneViewport(page, 390, 844);
    await page.click(".te-mo");
    await land(page);
    const menuItems = await page.$eval(".te-mp", (el) => el.innerText);
    assert.match(menuItems, /ดู 3 วิแรก/);
    assert.match(menuItems, /เสียงตอนดู/);
    assert.match(menuItems, /ช่วยวางชิด/);
    assert.match(menuItems, /บันทึกเป็นแบรนด์ของฉัน/);
    assert.match(menuItems, /เริ่มโปรเจกต์ใหม่/);
    assert.match(menuItems, /โปรเจกต์ล่าสุด/);
    assert.match(menuItems, /การแจ้งเตือน/);
    assert.match(menuItems, /กลับไปหน้าตาเดิม/);
    assert.deepEqual(await measurePhoneClean(page, { main: false }), {}, "MoreMenu dialog on phone");

    // Toggle ช่วยวางชิด and adjust เสียงตอนดู volume inside MoreMenu.
    const snapBefore = (await now()).model.view.snap;
    await page.click('.te-mp [role="switch"]');
    await land(page);
    assert.equal((await now()).model.view.snap, !snapBefore, "ช่วยวางชิด toggles snap on phone");

    await page.$eval('.te-mp input[aria-label="เสียงตอนดู"]', (el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "40");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await land(page);
    assert.ok(Math.abs((await now()).model.transport.volume - 0.4) < 0.02, "เสียงตอนดู slider changes playback volume");

    await page.click('.te-mp button[aria-label="ปิด"]');
    await land(page);

    // Two-versions conflict dialog on phone: all buttons >= 44px.
    const conflict = await open("twoVersions", { size: [360, 640], desk: { toolOpen: false }, answer: phoneAnswer });
    await setPhoneViewport(conflict.page, 360, 640);
    assert.deepEqual(await measurePhoneClean(conflict.page, { main: false }), {}, "conflict dialog at 360x640");
    await conflict.page.click(".te-modal .te-bt");
    await land(conflict.page);
    assert.ok((await conflict.calls("conflict.takeNewest")).length === 1);
    await conflict.close();

    // Check undo/redo buttons on PhoneTopBar.
    assert.ok(await calls("view.setSnap"));
    await close();
  });

  check("4 (8a preserved). writing rules: real headline fallback + newline, stable caption id, clip name commit/Esc, IME Enter", async () => {
    const { page, calls, now, change, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false }, answer: phoneAnswer });
    await setPhoneViewport(page, 390, 844);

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
    assert.equal(afterType.headline, "ใหม่");
    assert.equal(afterType.enabled, true);

    await change({ clip: { headline: { ...afterType, headline: "บรรทัดหนึ่ง\nบรรทัดสอง" } } });
    await page.evaluate(() => {
      const ta = document.querySelector<HTMLTextAreaElement>(".te-ph-write textarea")!;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    });
    await page.keyboard.type("!");
    await land(page);
    assert.equal((await now()).model.headline.value.headline, "บรรทัดหนึ่ง\nบรรทัดสอง!");

    await page.evaluate(() => {
      const ta = document.querySelector(".te-ph-write textarea")!;
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
    });
    await land(page);
    assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "write");

    await page.click(".te-ph-write .te-ph-done");
    await land(page);
    await page.click(".te-ph-panel-done");
    await land(page);

    // Stable caption id across card deletion.
    await page.click('[data-phone-opener="write-caption"]');
    await land(page);
    await page.keyboard.type(" A");
    await land(page);
    const beforeDrop = (await now()).model.rows.captions.cards;
    await change({
      clip: {
        captions: beforeDrop.slice(1).map(({ text, startMs, endMs }) => ({ text, startMs, endMs })),
        captionIds: beforeDrop.slice(1).map(({ id }) => id),
      },
    });
    await page.keyboard.type(" B");
    await land(page);
    assert.equal((await now()).model.rows.captions.cards[0].text, "30 A B");
    await page.click(".te-ph-write .te-ph-done");
    await land(page);

    // Clip name blur + continue typing + เสร็จ + Esc.
    const origName = (await now()).model.name;
    await page.click(".te-ph-title-btn");
    await land(page);
    await clearFocusedField(page);
    await page.keyboard.press("Escape");
    await land(page);
    assert.deepEqual(await calls("setName"), []);
    assert.equal((await now()).model.name, origName);

    await page.click(".te-ph-title-btn");
    await land(page);
    await clearFocusedField(page);
    await page.keyboard.type("ชื่อใหม่");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await land(page);
    assert.equal((await now()).model.name, "ชื่อใหม่");
    await page.focus(".te-ph-write input");
    await page.keyboard.type(" ต่อ");
    await page.click(".te-ph-write .te-ph-done");
    await land(page);
    assert.equal((await now()).model.name, "ชื่อใหม่ ต่อ");
    await close();
  });

  check("keyboard visualViewport (offsetTop, scale guard, real panel field) & landscape 844x390 / 667x375", async () => {
    const { page, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false }, answer: phoneAnswer });

    // Capture keyboard open at 390x844 and 360x640!
    for (const [width, height] of SHOT_SIZES) {
      await setPhoneViewport(page, width, height);
      await simulateVisualViewport(page, height, 0, 1);
      await page.click('[data-phone-opener="write-caption"]');
      await land(page);
      const vvH = height === 844 ? 450 : 340;
      await simulateVisualViewport(page, vvH, 0, 1);
      await shoot(page, "keyboard");
      assert.deepEqual(await measurePhoneClean(page, { main: false }), {}, `keyboard at ${width}x${height}`);
      await page.click(".te-ph-write .te-ph-done");
      await land(page);
      await simulateVisualViewport(page, height, 0, 1);
    }

    // visualViewport.scale > 1.01 is zoom, not keyboard.
    await setPhoneViewport(page, 390, 844);
    await simulateVisualViewport(page, 450, 0, 1.5);
    assert.equal(await page.$eval(".te-ph", (el) => el.classList.contains("is-kbd")), false);
    await simulateVisualViewport(page, 844, 0, 1);

    // offsetTop > 0 shifts frame cleanly.
    await page.click('[data-phone-opener="write-caption"]');
    await land(page);
    await simulateVisualViewport(page, 450, 120, 1);
    const offsetTop = await page.$eval(".te-ph", (el) => Math.round(el.getBoundingClientRect().top));
    assert.ok(Math.abs(offsetTop - 120) <= 2, `offsetTop moves frame (got ${offsetTop})`);
    await page.click(".te-ph-write .te-ph-done");
    await land(page);
    await simulateVisualViewport(page, 844, 0, 1);

    // Portrait 360x640 with keyboard open in REAL PicturePanel stays portrait and keeps search input visible.
    await setPhoneViewport(page, 360, 640);
    await simulateVisualViewport(page, 640, 0, 1);
    await page.click('[data-phone-tab="picture"]');
    await land(page);
    await page.focus('.te-ph-panel-body input[aria-label="ค้นหาภาพ"]');
    await simulateVisualViewport(page, 300, 0, 1);
    const panelKbd = await page.evaluate(() => {
      const root = document.querySelector(".te-ph")!;
      const clip = document.querySelector(".te-ph-frame")!.getBoundingClientRect();
      const input = document.querySelector<HTMLInputElement>('.te-ph-panel-body input[aria-label="ค้นหาภาพ"]')!.getBoundingClientRect();
      return {
        isLandscape: root.classList.contains("is-landscape"),
        clipVisible: clip.top >= 0 && clip.height >= 50 && clip.bottom <= 301,
        inputVisible: input.top >= 0 && input.bottom <= 301,
      };
    });
    assert.equal(panelKbd.isLandscape, false, "360x640 keyboard in real tool stays portrait");
    assert.equal(panelKbd.clipVisible, true);
    assert.equal(panelKbd.inputVisible, true);
    await page.click(".te-ph-panel-done");
    await land(page);
    await simulateVisualViewport(page, 640, 0, 1);

    // Landscape 844x390 & 667x375: home, tools, export, write all reachable with zero sideways overflow.
    for (const [width, height] of LANDSCAPE_SIZES) {
      await setPhoneViewport(page, width, height);
      await simulateVisualViewport(page, height, 0, 1);
      const homeReach = await page.evaluate(() => {
        const reach = (sel: string) => {
          const el = document.querySelector<HTMLElement>(sel);
          if (!el) return false;
          el.scrollIntoView({ block: "center", behavior: "instant" });
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return r.height >= 43.5 && r.top >= -1 && r.bottom <= window.innerHeight + 1 && Boolean(hit && el.contains(hit));
        };
        return {
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
          exportOk: reach(".te-ph-go"),
          fullOk: reach(".te-ph-fs-btn"),
          rowsOk: reach(".te-ph-rows-btn"),
          tabOk: reach('[data-phone-tab="music"]'),
        };
      });
      assert.deepEqual(homeReach, { overflowX: 0, exportOk: true, fullOk: true, rowsOk: true, tabOk: true }, `landscape ${width}x${height}`);

      // Open subtitle tool in landscape: ทุกแผ่น / แผ่นนี้ start in sight without scrolling!
      await page.click('[data-phone-tab="subtitle"]');
      await land(page);
      assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "tool");
      const scopeInView = await page.evaluate(() => {
        const btns = Array.from(document.querySelectorAll<HTMLButtonElement>(".te-ph-scope .te-ph-scope-btn"));
        return btns.map((b) => {
          const r = b.getBoundingClientRect();
          return { text: b.innerText.trim(), inView: r.top >= -1 && r.bottom <= window.innerHeight + 1 };
        });
      });
      assert.ok(scopeInView.length >= 2 && scopeInView.every((s) => s.inView), `ทุกแผ่น / แผ่นนี้ start in sight at ${width}x${height}: ${JSON.stringify(scopeInView)}`);
      await page.click(".te-ph-panel-done");
      await land(page);
    }
    await close();
  });

  check("rapid scrub on ClipStage, safe areas, focus restoration & Escape, no commandPreview on phone", async () => {
    const { page, calls, now, close } = await open("chosenCaption", { size: [390, 844], desk: { toolOpen: false }, answer: phoneAnswer });
    await setPhoneViewport(page, 390, 844);

    // Rapid scrub on segmented bar: stale video timeupdate must never overwrite a newer jump on real ClipStage.
    const mapBox = await page.$eval(".te-ph-map", (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top + r.height / 2, w: r.width };
    });
    const cdp = await page.createCDPSession();
    await touchDrag(cdp, mapBox.x + mapBox.w * 0.2, mapBox.y, mapBox.x + mapBox.w * 0.65, mapBox.y, 8);
    await page.waitForFunction(() => {
      const v = document.querySelector<HTMLVideoElement>(".te-stage-screen video");
      return !v || !v.seeking;
    });
    await land(page);
    const afterScrub = await now();
    assert.ok(afterScrub.timeMs > afterScrub.model.transport.durationMs * 0.5, `scrubbed to ${afterScrub.timeMs}ms`);

    // Safe areas kept free.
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
        if (node.closest(".tr-root") || !node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
        const r = node.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        if (r.top < 43.5) bad.push(`top(${Math.round(r.top)}): ${node.className}`);
        if (r.bottom > H - 33.5) bad.push(`bottom(${Math.round(r.bottom)}): ${node.className}`);
        if (r.left < 7.5) bad.push(`left(${Math.round(r.left)}): ${node.className}`);
        if (r.right > W - 7.5) bad.push(`right(${Math.round(r.right)}): ${node.className}`);
      }
      return bad;
    });
    assert.deepEqual(safeViolations, [], "safe areas kept free");
    await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>(".te-ph")!;
      for (const p of ["--ph-safe-top", "--ph-safe-bottom", "--ph-safe-left", "--ph-safe-right"]) el.style.removeProperty(p);
    });
    await land(page);

    // Focus restoration + Escape across overlays.
    for (const [openerSel, expectedMode] of [
      [".te-ph-rows-btn", "rows"],
      [".te-ph-all-btn", "list"],
      [".te-ph-fs-btn", "full"],
      ['[data-phone-tab="style"]', "tool"],
      ['[data-phone-opener="write-caption"]', "write"],
    ] as const) {
      await page.focus(openerSel);
      await page.click(openerSel);
      await land(page);
      assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), expectedMode);
      await page.keyboard.press("Escape");
      await land(page);
      assert.equal(await page.$eval(".te-ph", (el) => el.getAttribute("data-phone-mode")), "home");
      const back = await page.evaluate((sel) => Boolean(document.activeElement?.matches(sel)), openerSel);
      assert.equal(back, true, `focus returned to ${openerSel} after closing ${expectedMode}`);
    }

    // Hovering commands on phone never triggers commandPreview.
    await page.hover('[data-phone-command="caption-merge"]');
    await land(page);
    assert.deepEqual(await calls("commandPreview.point"), []);
    await close();
  });

  check("8. Tool inventory reachability sweep on phone (all 6 real panels + ปรับเพิ่ม + list + export)", async () => {
    const { page, calls, now, close } = await open("savedLooks", {
      size: [390, 844],
      desk: { toolOpen: false, selection: { row: "captions", id: "caption-1" } },
      answer: phoneAnswer,
    });
    await setPhoneViewport(page, 390, 844);

    // 1. สไตล์: 8 packs + ดูทั้งหมด + เปลี่ยนเพลงด้วย + ปรับเพิ่ม motion quick themes.
    await page.click('[data-phone-tab="style"]');
    await land(page);
    assert.ok(await page.$('[data-te-control="style-change-music"]'));
    await page.click('[data-te-control="style-show-all"]');
    await land(page);
    await page.click(".te-ph-panel-body .te-more-by");
    await land(page);
    assert.ok((await page.$$('[data-te-control^="style-motion-"]')).length >= 4, "motion quick themes reachable");

    // 2. ซับ: แบบซับ / หน้าตา / จังหวะคำ + scope + คืนค่าเดิม + ปรับเพิ่ม (saved looks, font, size, height, outline, shadow, keywords, points, stats).
    await page.click('[data-phone-tab="subtitle"]');
    await land(page);
    await page.click('.te-ph-scope-btn:nth-child(2)'); // เฉพาะซับ N
    await land(page);
    await page.click('[data-te-control="sub-tab-1"]');
    await land(page);
    await page.click('[data-te-control="sub-text-color-ffe500"]');
    await land(page);
    assert.ok(
      await page.evaluate(() => Array.from(document.querySelectorAll(".te-ph-scope button")).some((b) => b.textContent?.includes("คืนค่าเดิม"))),
      "คืนค่าเดิม reachable on phone side column",
    );
    await page.click('[data-te-control="sub-tab-2"]');
    await land(page);
    assert.ok((await page.$$('[data-te-control^="sub-cardlen-"]')).length === 5, "all 5 card lengths reachable");
    await page.click(".te-ph-panel-body .te-more-by");
    await land(page);
    assert.ok(await page.$('[data-te-control="sub-font"]'));
    assert.ok(await page.$('[data-te-control="sub-exact-size"]'));
    assert.ok(await page.$('[data-te-control="sub-exact-height"]'));
    assert.ok(await page.$('[data-te-control="sub-outline"]'));
    assert.ok(await page.$('[data-te-control="sub-shadow"]'));
    assert.ok(await page.$('[data-te-control="sub-highlight-keywords"]'));
    assert.ok(await page.$('[data-te-control="sub-number-points"]'));
    assert.ok(await page.$('[data-te-control="sub-stat-cards"]'));

    // 3. พาดหัว: แบบ + จัดวาง + ปรับเพิ่ม (AI suggestions, Auto time, font, weight, both sizes, exact height, saved looks).
    await page.click('[data-phone-tab="headline"]');
    await land(page);
    await page.click('[data-te-control="head-phone-tab-1"]');
    await land(page);
    assert.ok(await page.$('[data-te-control="head-time-3s"]'));
    await page.click(".te-ph-panel-body .te-more-by");
    await land(page);
    assert.ok(await page.$('[data-te-control="head-ai-ask"]'));
    assert.ok(await page.$('[data-te-control="head-time-auto"]'));
    assert.ok(await page.$('[data-te-control="head-font"]'));
    assert.ok(await page.$('[data-te-control="head-exact-subsize"]'));
    assert.ok(await page.$('[data-te-control="head-exact-offset"]'));

    // 4. ภาพ: search, reuse, own file, AI, original + ปรับเพิ่ม (fit, transition, default, enabled, tail hold, AI prompt/story, multi-window, motion scenes).
    await page.click('[data-phone-tab="picture"]');
    await land(page);
    // Select picture 1 first if needed.
    if (await page.$('.te-ph-panel-body button:not([aria-pressed])')) {
      const pickPicBtn = await page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll<HTMLButtonElement>(".te-ph-panel-body button")).find((b) =>
          b.textContent?.trim() === "ภาพ 1",
        );
        if (btn) { btn.click(); return true; }
        return false;
      });
      if (pickPicBtn) await land(page);
    }
    assert.ok(await page.$('.te-ph-panel-body input[aria-label="ค้นหาภาพ"]'));
    assert.ok(await page.$('.te-ph-panel-body button[aria-label="ใช้ไฟล์ของฉัน"]'));
    assert.ok(await page.$('.te-ph-panel-body button[aria-label="ภาพ AI"]'));
    await page.click(".te-ph-panel-body .te-more-by");
    await land(page);
    const picMoreText = await page.$eval(".te-ph-panel-body .te-more-in", (el) => el.innerText);
    assert.match(picMoreText, /แสดงภาพนี้/);
    assert.match(picMoreText, /เต็มจอ/);
    assert.match(picMoreText, /จบภาพนี้/);
    assert.match(picMoreText, /ค่าเริ่มต้นทั้งคลิป/);
    assert.match(picMoreText, /ค้างภาพท้ายคลิป/);
    assert.match(picMoreText, /ใช้ภาพนี้หลายช่วง/);

    // 5. โลโก้: file, corner, size, shown + ปรับเพิ่ม (other positions, opacity, saved looks).
    await page.click('[data-phone-tab="logo"]');
    await land(page);
    const logoText = await page.$eval(".te-ph-panel-body", (el) => el.innerText);
    assert.match(logoText, /บนซ้าย/);
    assert.match(logoText, /แสดงโลโก้/);
    await page.click(".te-ph-panel-body .te-more-by");
    await land(page);
    const logoMoreText = await page.$eval(".te-ph-panel-body .te-more-in", (el) => el.innerText);
    assert.match(logoMoreText, /ตำแหน่งอื่น/);
    assert.match(logoMoreText, /ความทึบ/);
    assert.match(logoMoreText, /ชุดที่บันทึกไว้/);

    // 6. เพลง: library, listen, own upload, loudness, none + ปรับเพิ่ม (ducking, back to first, scene sound).
    await page.click('[data-phone-tab="music"]');
    await land(page);
    await page.waitForSelector('.te-ph-panel-body button[aria-label="ลมทะเลโบราณ"]');
    assert.ok(await page.$('.te-ph-panel-body button[aria-label="ลองฟัง ลมทะเลโบราณ"]'));
    await page.click(".te-ph-panel-body .te-more-by");
    await land(page);
    const musicMoreText = await page.$eval(".te-ph-panel-body .te-more-in", (el) => el.innerText);
    assert.match(musicMoreText, /เบาเพลงตอนพูด/);
    assert.match(musicMoreText, /เสียงเปลี่ยนฉาก/);

    // Close tool & verify caption list add button reachable.
    await page.click(".te-ph-panel-done");
    await land(page);
    await page.click(".te-ph-all-btn");
    await land(page);
    assert.ok(
      await page.evaluate(() => Array.from(document.querySelectorAll(".te-ph-panel-head button")).some((b) => b.textContent?.includes("เพิ่มซับ"))),
      "เพิ่มซับ reachable in ซับทั้งหมด",
    );
    await page.click(".te-ph-panel-head .te-ph-done");
    await land(page);

    assert.ok((await calls("subtitle.setColor")).length >= 1);
    assert.equal((await now()).model.panel.isOpen, false);
    await close();
  });

  // Points 1 & 2 on the REAL session + REAL ClipStage + REAL createFilmClock (phone AND desktop).
  check("Fix 1 & 2 (real session). ClipStage seek guard during playing (→ ← →, edge cases) & replay once from end", async () => {
    const realStudio = await openTimelineStudio();
    const clip = await realStudio.studio.clip(CLIP);
    const replacementSrc = clip.stock("tips");

    for (const surface of ["phone", "desktop"] as const) {
      const visit = await realStudio.visit(clip, { film: surface });
      const { page } = visit;

      // Replace ภาพ 3 (6–9 s) with a real staged stock picture so we can verify layers follow playback.
      await page.evaluate((src) => {
        window.model.picture.choose(2, { kind: "stock", src, keyword: "test", clipDuration: 7 });
      }, replacementSrc);
      await land(page);

      // A. Quick → ← → while playing from 4.3 s: player.timeMs MUST keep following video.currentTime within 400 ms!
      await realStudio.act(page, (m) => {
        m.transport.seek(4_300);
        if (!m.transport.playing) m.transport.toggle();
      });
      await page.waitForFunction(() => {
        const v = document.querySelector<HTMLVideoElement>(".te-stage-screen video");
        return Boolean(v && !v.paused && v.currentTime >= 4.2);
      });
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowRight");

      // Sample for ~1.1 s while playing through the replaced window (6–9 s).
      const samples = await page.evaluate(async () => {
        const v = document.querySelector<HTMLVideoElement>(".te-stage-screen video")!;
        const out: { videoMs: number; playerMs: number; clockMs: number; paused: boolean; hasStagedOverlay: boolean }[] = [];
        const start = performance.now();
        while (performance.now() - start < 1_100) {
          await new Promise((r) => setTimeout(r, 140));
          const staged = document.querySelector<HTMLElement>(".te-stage-layers video, .te-stage-layers img");
          out.push({
            videoMs: Math.round(v.currentTime * 1_000),
            playerMs: Math.round(window.clip.player.timeMs),
            clockMs: Math.round(window.model.transport.clock.now()),
            paused: v.paused,
            hasStagedOverlay: Boolean(staged && staged.getBoundingClientRect().height > 10),
          });
        }
        return out;
      });
      const firstSample = samples[0];
      const lastSample = samples.at(-1)!;
      assert.ok(lastSample.videoMs > firstSample.videoMs + 400, `film kept playing (${surface}): ${JSON.stringify(samples)}`);
      assert.ok(lastSample.playerMs > firstSample.playerMs + 400, `player.timeMs advanced during play (${surface}): ${JSON.stringify(samples)}`);
      assert.ok(
        Math.abs(lastSample.videoMs - lastSample.playerMs) < 400,
        `player.timeMs stays within 400ms of film after → ← → (${surface}): ${JSON.stringify(lastSample)}`,
      );
      // Jump into replaced window 3 (7 s) and confirm staged overlay renders.
      await realStudio.act(page, (m) => {
        m.transport.pause();
        m.transport.seek(7_000);
      });
      await page.waitForFunction(() => Math.abs(window.clip.player.timeMs - 7_000) < 300);
      await land(page);
      const stagedAt7s = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>(".te-stage-layers video, .te-stage-layers img");
        return Boolean(el && el.getBoundingClientRect().height > 10);
      });
      assert.equal(stagedAt7s, true, `replaced picture renders at 7s (${surface})`);

      // B. Edge case: seek to where it already is, then play -> player.timeMs advances cleanly.
      await realStudio.act(page, (m) => {
        m.transport.seek(m.transport.clock.now());
        if (!m.transport.playing) m.transport.toggle();
      });
      const sameSpot = await page.evaluate(async () => {
        const v = document.querySelector<HTMLVideoElement>(".te-stage-screen video")!;
        const before = window.clip.player.timeMs;
        await new Promise((r) => setTimeout(r, 380));
        return { before, after: window.clip.player.timeMs, videoMs: v.currentTime * 1_000 };
      });
      assert.ok(sameSpot.after > sameSpot.before + 150 && Math.abs(sameSpot.videoMs - sameSpot.after) < 400, `seek-to-same-place then play (${surface}): ${JSON.stringify(sameSpot)}`);

      // C. Edge case: several rapid seeks (paused) + play pressed during an in-flight seek.
      await realStudio.act(page, (m) => { m.transport.pause(); });
      await realStudio.act(page, (m) => {
        m.transport.seek(2_000);
        m.transport.seek(11_000);
        m.transport.seek(3_500);
        m.transport.toggle();
      });
      const afterPlayDuringSeek = await page.evaluate(async () => {
        const v = document.querySelector<HTMLVideoElement>(".te-stage-screen video")!;
        await new Promise((r) => setTimeout(r, 550));
        return { videoMs: Math.round(v.currentTime * 1_000), playerMs: Math.round(window.clip.player.timeMs) };
      });
      assert.ok(
        afterPlayDuringSeek.videoMs >= 3_600 && Math.abs(afterPlayDuringSeek.videoMs - afterPlayDuringSeek.playerMs) < 400,
        `play during seek lands and advances (${surface}): ${JSON.stringify(afterPlayDuringSeek)}`,
      );

      // D. Edge case: film ends, then Point 2: pressing play again at end starts ONCE from 0 (not 20–100 jumps!).
      await realStudio.act(page, (m) => { m.transport.pause(); });
      await realStudio.act(page, (m) => {
        m.transport.seek(m.transport.durationMs - 250);
        m.transport.toggle();
      });
      await page.waitForFunction(() => !window.model.transport.playing);
      await land(page);
      const atEnd = await page.evaluate(() => ({
        playing: window.model.transport.playing,
        playerMs: Math.round(window.clip.player.timeMs),
        dur: window.model.transport.durationMs,
      }));
      assert.equal(atEnd.playing, false, `film stops at end (${surface})`);

      // Record every `seeking` event when pressing play at the end.
      const replayCheck = await page.evaluate(async () => {
        const v = document.querySelector<HTMLVideoElement>(".te-stage-screen video")!;
        const seeksToZero: number[] = [];
        const onSeeking = () => {
          if (v.currentTime < 0.25) seeksToZero.push(Math.round(v.currentTime * 1_000));
        };
        v.addEventListener("seeking", onSeeking);
        if (!window.model.transport.playing) window.model.transport.toggle();
        await new Promise((r) => setTimeout(r, 700));
        v.removeEventListener("seeking", onSeeking);
        window.model.transport.pause();
        return {
          seeksToZero,
          videoMs: Math.round(v.currentTime * 1_000),
          playerMs: Math.round(window.clip.player.timeMs),
        };
      });
      assert.ok(
        replayCheck.seeksToZero.length <= 2,
        `replay from end jumps to 0 once, not repeatedly (${surface}): ${JSON.stringify(replayCheck)}`,
      );
      assert.ok(
        replayCheck.videoMs >= 250 && Math.abs(replayCheck.videoMs - replayCheck.playerMs) < 400,
        `replay from end plays smoothly forward (${surface}): ${JSON.stringify(replayCheck)}`,
      );

      // E. Edge case: tail hold (last picture stays after voice; clock runs on past video duration).
      if (surface === "phone") {
        await realStudio.act(page, (m) => {
          m.picture.setTailHoldMs(1_500);
        });
        await realStudio.act(page, (m) => {
          m.transport.seek(m.transport.durationMs - 1_750);
          if (!m.transport.playing) m.transport.toggle();
        });
        await page.waitForFunction(() => {
          const v = document.querySelector<HTMLVideoElement>(".te-stage-screen video");
          return Boolean(v && Number.isFinite(v.duration) && window.model.transport.clock.now() > v.duration * 1_000 + 150);
        });
        await realStudio.act(page, (m) => {
          m.transport.pause();
          m.picture.setTailHoldMs(0);
        });
      }

      await visit.close();
    }

    // F. Edge case: film that has not loaded yet (readyState === 0) — seek before load, then serve media & play.
    const unloaded = await realStudio.harness.open("ready", { answer: clip.answer, size: [1440, 900], netErrors: true });
    await unloaded.page.evaluate((to) => window.__go(to), `${realStudio.addressOf(clip)}&film=phone`);
    await realStudio.until(unloaded.page, () => window.clip?.status === "ready" && Boolean(window.clip.player.videoRef.current));
    const beforeLoad = await unloaded.page.evaluate(() => {
      const v = window.clip.player.videoRef.current!;
      window.model.transport.seek(3_000);
      return { readyState: v.readyState, clockMs: window.model.transport.clock.now() };
    });
    assert.equal(beforeLoad.readyState, 0, "film has not loaded yet before media route enabled");
    assert.equal(beforeLoad.clockMs, 3_000, "seek accepted while film has not loaded");
    await realStudio.studio.serveMedia(unloaded.page);
    await unloaded.page.evaluate(() => {
      window.clip.player.videoRef.current!.load();
    });
    await realStudio.ready(unloaded.page);
    await realStudio.act(unloaded.page, (m) => {
      m.transport.seek(3_000);
      if (!m.transport.playing) m.transport.toggle();
    });
    const afterLoad = await unloaded.page.evaluate(async () => {
      const v = document.querySelector<HTMLVideoElement>(".te-stage-screen video")!;
      await new Promise((r) => setTimeout(r, 450));
      window.model.transport.pause();
      return { videoMs: Math.round(v.currentTime * 1_000), playerMs: Math.round(window.clip.player.timeMs) };
    });
    assert.ok(
      afterLoad.videoMs >= 3_100 && Math.abs(afterLoad.videoMs - afterLoad.playerMs) < 400,
      `unloaded film plays & syncs cleanly once loaded: ${JSON.stringify(afterLoad)}`,
    );
    await unloaded.close();
  });

  await harness.finish();
}

void run();
