/**
 * Browser verification for Task 4 (Computer frame of the detailed editor):
 * TopBar, CaptionList, ClipStage, MiddleBar, Notices, MoreMenu, PanelRail.
 *
 * Run:
 *   node --conditions=react-server --import tsx scripts/verify-timeline-frame-browser.mts
 */
import assert from "node:assert/strict";
import {
  cutOff,
  everyWidth,
  letters,
  measureTimeline,
  openTimelineHarness,
  pressable,
  TIMELINE_SIZES,
} from "./timeline-browser-harness.mts";
import { contrast, firstScreen, land, shoot, sidewaysScroll, wind } from "./clip-browser-harness.mts";
import { TIMELINE } from "../src/app/(dashboard)/video-editor/_v2/timeline/types";

const PARTS = `
import { TopBar } from "./src/app/(dashboard)/video-editor/_v2/timeline/TopBar";
import { MoreMenu } from "./src/app/(dashboard)/video-editor/_v2/timeline/MoreMenu";
import { Notices } from "./src/app/(dashboard)/video-editor/_v2/timeline/Notices";
import { CaptionList } from "./src/app/(dashboard)/video-editor/_v2/timeline/CaptionList";
import { ClipStage } from "./src/app/(dashboard)/video-editor/_v2/timeline/ClipStage";
import { MiddleBar } from "./src/app/(dashboard)/video-editor/_v2/timeline/MiddleBar";
import { PanelRail } from "./src/app/(dashboard)/video-editor/_v2/timeline/PanelRail";
const parts = { TopBar, MoreMenu, Notices, CaptionList, ClipStage, MiddleBar, PanelRail };
`;

const COMPUTER_SIZES = [
  [1920, 1080],
  [1440, 900],
  [1280, 720],
  [1180, 820],
  [1024, 768],
] as const;

const SKIP_CLIP = "[data-te-clip-layers], [data-te-presenter-tool]";

/** Asserts that Tab and Shift+Tab never leave `dialogSelector` and wrap cleanly at both ends. */
async function assertModalFocusTrap(
  page: import("puppeteer").Page,
  dialogSelector: string,
  label: string,
): Promise<void> {
  const focusableCount = await page.$eval(dialogSelector, (dialog) => {
    const sel = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return [...dialog.querySelectorAll<HTMLElement>(sel)].filter((el) => el.getClientRects().length > 0).length;
  });
  assert.ok(focusableCount >= 1, `${label}: dialog has focusable controls`);

  // Tab through every item + 3 extra presses -> must stay inside dialog on every single step
  for (let step = 0; step < focusableCount + 3; step += 1) {
    await page.keyboard.press("Tab");
    const inside = await page.$eval(
      dialogSelector,
      (dialog) => dialog.contains(document.activeElement),
    );
    assert.equal(inside, true, `${label}: Tab step ${step + 1} escaped dialog`);
  }

  // Shift+Tab through every item + 3 extra presses -> must also stay inside dialog on every step
  for (let step = 0; step < focusableCount + 3; step += 1) {
    await page.keyboard.down("Shift");
    await page.keyboard.press("Tab");
    await page.keyboard.up("Shift");
    const inside = await page.$eval(
      dialogSelector,
      (dialog) => dialog.contains(document.activeElement),
    );
    assert.equal(inside, true, `${label}: Shift+Tab step ${step + 1} escaped dialog`);
  }
}

/** Asserts no caption row is partially cut by `.te-rows` bottom edge and `อีก N แผ่น` matches true hidden count. */
async function assertNoCutCaptionRows(page: import("puppeteer").Page, label: string): Promise<{ up: number; down: number }> {
  const report = await page.evaluate(() => {
    const rows = document.querySelector<HTMLElement>(".te-rows");
    if (!rows) return null;
    const rowsRect = rows.getBoundingClientRect();
    const topCap = document.querySelector<HTMLElement>("[data-te-cap-up]");
    const botCap = document.querySelector<HTMLElement>("[data-te-cap-down]");
    const visibleTop = topCap ? topCap.getBoundingClientRect().bottom : rowsRect.top;
    const visibleBottom = botCap ? botCap.getBoundingClientRect().top : rowsRect.bottom;
    const items = [...rows.querySelectorAll<HTMLElement>("[data-caption-id]")];
    const cutBottom: string[] = [];
    const cutTop: string[] = [];
    let hiddenBelow = 0;
    let hiddenAbove = 0;
    for (const el of items) {
      const r = el.getBoundingClientRect();
      if (r.top < visibleBottom - 1.5 && r.bottom > visibleBottom + 1.5) {
        cutBottom.push(el.dataset.captionId ?? "?");
      }
      if (r.top < visibleTop - 1.5 && r.bottom > visibleTop + 1.5) {
        cutTop.push(el.dataset.captionId ?? "?");
      }
      if (r.bottom > visibleBottom + 1.5) hiddenBelow += 1;
      if (r.top < visibleTop - 1.5) hiddenAbove += 1;
    }
    const downAttr = botCap?.dataset.teCapDown;
    const upAttr = topCap?.dataset.teCapUp;
    return {
      cutBottom,
      cutTop,
      hiddenBelow,
      hiddenAbove,
      shownDown: downAttr ? Number(downAttr) : 0,
      shownUp: upAttr ? Number(upAttr) : 0,
    };
  });
  assert.ok(report, `${label}: .te-rows present`);
  assert.deepEqual(report.cutBottom, [], `${label}: no caption row cut at bottom edge`);
  assert.deepEqual(report.cutTop, [], `${label}: no caption row cut at top edge`);
  assert.equal(report.shownDown, report.hiddenBelow, `${label}: อีก N แผ่น (${report.shownDown}) matches true hidden below (${report.hiddenBelow})`);
  assert.equal(report.shownUp, report.hiddenAbove, `${label}: ก่อนหน้า N แผ่น (${report.shownUp}) matches true hidden above (${report.hiddenAbove})`);
  return { up: report.shownUp, down: report.shownDown };
}

const harness = await openTimelineHarness({ parts: PARTS });
const { check, open } = harness;

check("all 5 computer widths (1920, 1440, 1280, 1180, 1024): clean layout, spacing, and distinct back/close icons", async () => {
  const { page, close } = await open("chosenCaption", { size: [1440, 900] });
  await wind(page, 1_000);

  for (const [width, height] of COMPUTER_SIZES) {
    await page.setViewport({ width, height });
    await land(page);
    await shoot(page, "frame-chosen-caption");
    assert.deepEqual(
      await measureTimeline(page, { main: true, skip: SKIP_CLIP }),
      {},
      `chosenCaption at ${width}x${height}`,
    );
  }

  // Verify small-things geometry at 1440x900 and 1280x720
  for (const [width, height] of [[1440, 900], [1280, 720]] as const) {
    await page.setViewport({ width, height });
    await land(page);
    const metrics = await page.evaluate(() => {
      const sv = document.querySelector(".te-sv")?.getBoundingClientRect();
      const frame = document.querySelector(".te-stage-frame")?.getBoundingClientRect();
      const more = document.querySelector(".te-mo")?.getBoundingClientRect();
      const cmds = [...document.querySelectorAll(".te-cm .te-cmd")].map((el) => el.getBoundingClientRect());
      const gaps = cmds.slice(1).map((rect, i) => Math.round(rect.left - cmds[i].right));
      const backPath = document.querySelector('[aria-label="กลับไปหน้าคลิป"] svg path')?.getAttribute("d") ?? "";
      return {
        svToFrame: sv && frame ? Math.round(frame.left - sv.right) : -1,
        moreToEdge: more ? Math.round(window.innerWidth - more.right) : -1,
        gaps,
        frameHeight: frame ? Math.round(frame.height) : 0,
        backPath,
      };
    });
    assert.ok(metrics.svToFrame >= 8, `save sign gap from frame at ${width}: ${metrics.svToFrame}px`);
    assert.ok(metrics.moreToEdge >= 8, `more button distance from edge at ${width}: ${metrics.moreToEdge}px`);
    assert.ok(metrics.gaps.length >= 2 && new Set(metrics.gaps).size === 1, `even command gaps at ${width}: ${metrics.gaps}`);
    assert.ok(metrics.frameHeight >= 400, `clip uses free height at ${width}x${height}: ${metrics.frameHeight}px`);
    assert.ok(metrics.backPath.length > 0, "back icon exists");
  }

  // Verify back icon differs from close icon (open MoreMenu to read close icon)
  const backPath = await page.$eval('[aria-label="กลับไปหน้าคลิป"] svg path', (el) => el.getAttribute("d"));
  await page.click(".te-mo");
  await land(page);
  const closePath = await page.$eval('[aria-label="ปิด"] svg path', (el) => el.getAttribute("d"));
  assert.notEqual(backPath, closePath, "back arrow and close icon must be different signs");
  await page.keyboard.press("Escape");
  await close();
});

check("below 1280px (1180 and 1024): caption list sits behind button, opens in drawer, closes with Escape", async () => {
  const { page, close } = await open("chosenCaption", { size: [1180, 820] });
  assert.equal(await page.$(".te-list-wrap"), null, "inline caption list hidden below 1280px");
  assert.ok(await page.$(".te-list-toggle"), "caption list button visible below 1280px");

  // Open drawer with mouse, verify focus trap (Tab & Shift+Tab)
  await page.click(".te-list-toggle");
  await page.waitForSelector(".te-list-drawer");
  await shoot(page, "frame-list-drawer-1180");
  assert.deepEqual(await measureTimeline(page, { skip: SKIP_CLIP }), {}, "open list drawer at 1180x820");
  await assertModalFocusTrap(page, ".te-list-drawer", "CaptionList drawer 1180");

  // Close with Escape and verify focus returns to trigger button
  await page.keyboard.press("Escape");
  await land(page);
  assert.equal(await page.$(".te-list-drawer"), null, "Escape closes drawer");
  const focusedClass = await page.evaluate(() => document.activeElement?.className ?? "");
  assert.match(focusedClass, /te-list-toggle/, "focus returns to toggle button after Escape");

  // Open with keyboard at 1024x768, verify drawer backdrop covers TopBar too (item 10)
  await page.setViewport({ width: 1024, height: 768 });
  await land(page);
  await page.focus(".te-list-toggle");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".te-list-drawer");
  await shoot(page, "frame-list-drawer-1024");
  assert.deepEqual(await measureTimeline(page, { skip: SKIP_CLIP }), {}, "open list drawer at 1024x768");
  const topCoveredByBackdrop = await page.evaluate(() => {
    const top = document.querySelector<HTMLElement>(".te-top");
    if (!top) return false;
    const r = top.getBoundingClientRect();
    const hit = document.elementFromPoint(r.right - 80, r.top + r.height / 2);
    return Boolean(hit?.classList.contains("te-backdrop"));
  });
  assert.equal(topCoveredByBackdrop, true, "open drawer backdrop at 1024x768 must cover the top bar too");

  // Close via backdrop click -> focus returns to toggle button
  await page.evaluate(() => {
    const top = document.querySelector<HTMLElement>(".te-top")!.getBoundingClientRect();
    const hit = document.elementFromPoint(top.right - 80, top.top + top.height / 2) as HTMLElement | null;
    hit?.click();
  });
  await land(page);
  assert.equal(await page.$(".te-list-drawer"), null, "clicking backdrop closes drawer");
  assert.match(
    await page.evaluate(() => document.activeElement?.className ?? ""),
    /te-list-toggle/,
    "focus returns to toggle button after backdrop click",
  );

  // Reopen and close via close button -> focus returns to toggle button
  await page.click(".te-list-toggle");
  await page.waitForSelector(".te-list-drawer");
  await page.click('[aria-label="ปิดรายการซับ"]');
  await land(page);
  assert.equal(await page.$(".te-list-drawer"), null);
  assert.match(
    await page.evaluate(() => document.activeElement?.className ?? ""),
    /te-list-toggle/,
    "focus returns to toggle button after close button",
  );
  await close();
});

check("TopBar: name edit, save states, steps are not buttons, minutes left, export button progress", async () => {
  const { page, calls, change, now, close } = await open("longName", { size: [1440, 900] });
  assert.deepEqual(await measureTimeline(page, { main: true, skip: SKIP_CLIP }), {}, "longName has no cut-off fault");

  // Steps must NOT be buttons
  const stepButtons = await page.$$eval(".te-steps button", (nodes) => nodes.length);
  assert.equal(stepButtons, 0, "steps are a sign, not buttons");
  const stepText = await page.$eval(".te-steps", (el) => el.textContent?.replace(/\s+/g, " ").trim());
  assert.equal(stepText, "สคริปต์เสียงและภาพตัดต่อ");

  // Minutes left from /api/user/me (80 - 3 = 77)
  await page.waitForFunction(() => document.querySelector(".te-qt")?.textContent?.includes("77"));
  assert.equal(await page.$eval(".te-qt", (el) => el.textContent?.trim()), "เหลือ 77 นาที");

  // Item 1a: Esc in clip name cancels abandoned words without calling setName
  const originalName = (await now()).model.name;
  await page.click('[aria-label="แก้ชื่อคลิป"]');
  await page.keyboard.type("ชื่อที่ยกเลิก");
  await page.keyboard.press("Escape");
  await land(page);
  assert.equal((await calls("setName")).length, 0, "Esc in clip name must not save abandoned words");
  assert.equal((await now()).model.name, originalName, "Esc keeps original clip name");
  assert.equal(await page.$eval(".te-nm", (el) => (el as HTMLInputElement).value), originalName);

  // Item 1b: focusing clip name without typing must not overwrite an external name change on blur
  await page.focus(".te-nm");
  await change({ desk: { name: "ชื่ออัปเดตจากภายนอก" } });
  await land(page);
  await page.evaluate(() => (document.querySelector<HTMLInputElement>(".te-nm"))?.blur());
  await land(page);
  assert.equal((await calls("setName")).length, 0, "blur without typing must not overwrite newer name");
  assert.equal((await now()).model.name, "ชื่ออัปเดตจากภายนอก");
  assert.equal(await page.$eval(".te-nm", (el) => (el as HTMLInputElement).value), "ชื่ออัปเดตจากภายนอก");

  // Edit clip name via pen button + keyboard
  await page.click('[aria-label="แก้ชื่อคลิป"]');
  await page.keyboard.type("คลิปใหม่ของฉัน");
  await page.keyboard.press("Enter");
  await land(page);
  assert.equal((await now()).model.name, "คลิปใหม่ของฉัน");
  assert.ok((await calls("setName")).length >= 1);

  // Back arrow calls links.back
  await page.click('[aria-label="กลับไปหน้าคลิป"]');
  assert.equal((await calls("links.back")).length, 1);

  // Save states: saving, unsaved (retry button), saved
  await change({ desk: { save: "saving" } });
  assert.match(await page.$eval(".te-sv", (el) => el.textContent ?? ""), /กำลังบันทึก/);
  await change({ desk: { save: "unsaved" } });
  await page.click(".te-sv-btn");
  assert.equal((await calls("save.now")).length, 1);

  // Export button progress when box closed
  await change({ desk: { exporting: { step: "making", percent: 40 } } });
  assert.match(await page.$eval(".te-go", (el) => el.textContent ?? ""), /40%/);
  await page.click(".te-go");
  assert.equal((await calls("exporting.open")).length, 1);
  await close();
});

check("CaptionList: select, edit text, add caption, off-limits reason, empty caption, agent badge, ownUpload", async () => {
  const { page, calls, now, close } = await open("chosenCaption", { size: [1440, 900] });

  // Edit chosen caption text
  const input = await page.$(".te-rw-input");
  assert.ok(input, "chosen caption opens inline input");
  await input.click();
  await page.evaluate(() => {
    const el = document.querySelector<HTMLInputElement>(".te-rw-input");
    el?.select();
  });
  await page.keyboard.press("Backspace");
  await page.keyboard.type("ข้อความใหม่");
  await land(page);
  assert.equal((await now()).model.words.captions[1].text, "ข้อความใหม่");
  assert.ok((await calls("words.setText")).length >= 1);

  // Click another caption row -> selects it
  await page.click('[data-caption-id="caption-3"]');
  await land(page);
  assert.equal((await now()).model.selection?.id, "caption-3");

  // Click "เพิ่มซับ" while playhead is on a caption -> off-limits, stays reachable and says reason
  await page.click(".te-lh .te-lk");
  await land(page);
  const said = await page.$eval(".te-toast", (el) => el.textContent?.trim() ?? "");
  assert.ok(said.length > 0, "off-limits add caption says reason");
  await close();

  // Empty caption & agent draft & ownUpload
  for (const sample of ["emptyCaption", "agentDraft", "ownUpload"] as const) {
    const run = await open(sample, { size: [1440, 900] });
    assert.deepEqual(await measureTimeline(run.page, { main: true, skip: SKIP_CLIP }), {}, sample);
    if (sample === "agentDraft") {
      assert.ok(await run.page.$(".te-agent-tag"), "agentDraft displays AI แก้ tag");
    }
    await run.close();
  }
});

check("CaptionList whole-line caps (no cut rows at 1440x900 & 1280x720, true N, click scrolls) & follow while playing", async () => {
  // Check whole-line caps at rest at 1440x900 and 1280x720 on longName & shortCards
  for (const [sample, size] of [
    ["longName", [1440, 900]],
    ["longName", [1280, 720]],
    ["shortCards", [1440, 900]],
    ["shortCards", [1280, 720]],
  ] as const) {
    const run = await open(sample, { size: [size[0], size[1]] });
    await land(run.page);
    await shoot(run.page, `frame-caps-${sample}`);
    const atRest = await assertNoCutCaptionRows(run.page, `${sample} at ${size[0]}x${size[1]}`);
    if (sample === "shortCards") {
      assert.ok(atRest.down > 0, `shortCards at ${size[0]}x${size[1]} shows อีก N แผ่น`);
      assert.equal(atRest.up, 0, `shortCards at rest has no ก่อนหน้า cap`);
      assert.deepEqual(await measureTimeline(run.page, { main: true, skip: SKIP_CLIP }), {}, `shortCards clean at ${size[0]}x${size[1]}`);
      await land(run.page);

      // Click "อีก N แผ่น" -> scrolls down, reveals "ก่อนหน้า M แผ่น" with true M and no cut bottom row
      await run.page.click(".te-mr-bottom .te-mr-btn");
      await land(run.page);
      const afterDown = await assertNoCutCaptionRows(run.page, `shortCards after clicking อีก N แผ่น at ${size[0]}x${size[1]}`);
      assert.ok(afterDown.up > 0, "clicking อีก N แผ่น scrolls on and shows ก่อนหน้า M แผ่น");
      assert.ok(afterDown.down < atRest.down, "hidden below count decreases after scrolling on");

      // Click "ก่อนหน้า M แผ่น" -> scrolls back up
      await run.page.click(".te-mr-top .te-mr-btn");
      await land(run.page);
      const afterUp = await assertNoCutCaptionRows(run.page, `shortCards after clicking ก่อนหน้า M แผ่น at ${size[0]}x${size[1]}`);
      assert.ok(afterUp.up < afterDown.up, "clicking ก่อนหน้า M แผ่น scrolls back up");
    }
    await run.close();
  }

  // Review gap: following active caption while playing + manual scroll pauses follow + "ตามซับที่กำลังเล่น" resumes
  const playRun = await open("shortCards", { size: [1280, 720] });
  await land(playRun.page);
  const cards = (await playRun.now()).model.rows.captions.cards;
  const lateCard = cards[cards.length - 1];
  assert.ok(lateCard, "shortCards has many captions");
  await playRun.change({ desk: { playing: true }, timeMs: lateCard.startMs + 50 });
  await land(playRun.page);
  const scrolledToLate = await playRun.page.$eval(".te-rows", (el) => el.scrollTop);
  assert.ok(scrolledToLate > 0, `following while playing auto-scrolls .te-rows (scrollTop=${scrolledToLate})`);

  // User manually scrolls up while playing -> "ตามซับที่กำลังเล่น" appears
  await playRun.page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".te-rows");
    if (el) {
      el.scrollTop = 0;
      el.dispatchEvent(new Event("scroll"));
    }
  });
  await land(playRun.page);
  const followBtn = await playRun.page.$(".te-follow-bar button");
  assert.ok(followBtn, "manual scroll while playing shows ตามซับที่กำลังเล่น button");
  await followBtn.click();
  await land(playRun.page);
  assert.equal(await playRun.page.$(".te-follow-bar button"), null, "clicking ตามซับที่กำลังเล่น resumes follow");
  assert.ok((await playRun.page.$eval(".te-rows", (el) => el.scrollTop)) > 0, "resuming follow scrolls back to active caption");
  await playRun.close();
});

check("caption divider never shrinks the list on Right after resizing both other panes", async () => {
  const { page, close } = await open("normal", { size: [1280, 720] });
  for (const [selector, dx, dy] of [[".te-sep-panel", -60, 0], [".te-sep-h", 0, -40]] as const) {
    const { x, y } = await page.$eval(selector, el => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy);
    await page.mouse.up();
    await land(page);
  }
  const width = () => page.$eval(".te-list-wrap", el => el.getBoundingClientRect().width);
  const before = await width();
  await page.focus(".te-sep-list");
  await page.keyboard.press("ArrowRight");
  await land(page);
  const after = await width();
  assert.ok(after >= before, `Right moved the list from ${before} to ${after}`);
  assert.ok(before <= await page.$eval(".te-sep-list", el => Number(el.getAttribute("aria-valuemax"))));
  await close();
});

for (const test of ["save over subtitles", "keyboard placement"]) check("presenter tool " + test, async () => {
  const { page, change, close, calls } = await open("presenterPlace", {
    size: [1280, 720],
    answer: ({ path }) => {
      if (path.startsWith("/api/avatar-presets/")) return { body: { layout: null } };
      if (path === "/api/heygen/preview-bg") return { body: { previewUrl: null } };
      return null;
    },
  });
  const tool = "[data-te-presenter-tool]";
  await page.waitForSelector(tool);
  if (test === "save over subtitles") {
    await change({ timeMs: 6_200 });
    await wind(page, 6_200);
    await land(page);
    const hits = await page.$eval(tool, el => {
      const save = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("บันทึกตำแหน่งนี้"))!;
      const r = save.getBoundingClientRect();
      const sub = document.querySelector(".te-stage-sub-drag > div")!.getBoundingClientRect();
      const x = (Math.max(r.left, sub.left) + Math.min(r.right, sub.right)) / 2;
      const y = (Math.max(r.top, sub.top) + Math.min(r.bottom, sub.bottom)) / 2;
      return { overlap: y > sub.top && y < sub.bottom && y > r.top && y < r.bottom,
        save: save.contains(document.elementFromPoint(x, y)),
        layer: document.elementsFromPoint(x, y).some(node => !!node.closest("[data-te-clip-layers]")) };
    });
    assert.deepEqual(hits, { overlap: true, save: true, layer: false });
  } else {
    assert.ok(await page.$(tool + " [tabindex='0']:focus"), "opening focuses the presenter");
    await page.keyboard.press("Space");
    await land(page);
    assert.equal((await page.$eval(tool + " [tabindex='0']", el => getComputedStyle(el).outlineColor)), "rgb(255, 255, 255)");
    assert.equal((await calls("transport.toggle")).length, 0);
    const slider = tool + " input[type=range]";
    await page.focus(slider);
    await page.keyboard.down("Shift");
    await page.keyboard.press("Tab");
    await page.keyboard.up("Shift");
    const box = tool + " [tabindex='0']:focus";
    assert.ok(await page.$(box), "Shift+Tab from size reaches the presenter");
    for (const selector of [box, slider]) assert.match(await page.$eval(selector, el => el.getAttribute("aria-label") ?? ""), /[ก-๙]/);
    const position = () => page.$eval(box, el => [parseFloat(el.style.left), parseFloat(el.style.top)]);
    const start = await position();
    await page.keyboard.press("ArrowLeft");
    const small = await position();
    await page.keyboard.down("Shift");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.up("Shift");
    const big = await position();
    assert.ok(start[0] > small[0] && small[0] - big[0] > start[0] - small[0]);
    await page.keyboard.press("ArrowUp");
    assert.ok((await position())[1] < start[1]);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowRight");
    assert.ok((await position())[0] > big[0]);
    assert.equal((await position())[1], start[1]);
  }
  await close();
});

check("ClipStage: real preview layers (broll, headline, stat cards, logo), headline & subtitle drag, small-clip scale, presenter tool", async () => {
  // Real layers with staged broll, headline, stat cards, captions + headline drag (item 5) + subtitle drag + small clip scale (item 6)
  const { page, calls, change, now, close } = await open("picturesWait", { size: [1440, 900] });
  const waited = (await now()).model.picture.windows.find((w) => w.edit !== null)!;
  const midMs = Math.round((waited.startMs + waited.endMs) / 2);
  await change({ timeMs: midMs });
  await wind(page, midMs);
  assert.ok(await page.$(".te-stage-video"), "video rendered");
  assert.ok(await page.$("[data-staged-broll-preview]"), "real StagedBrollPreview rendered");

  // Inject a stat card at 1s and verify StatCardPreview renders it on the clip (review gap)
  await change({
    timeMs: 1_000,
    session: {
      player: {
        plannedStatCards: [
          { id: "stat-1", valueText: "300%", labelText: "ยอดขายโตขึ้น", startMs: 0, endMs: 4_000 },
        ],
      },
    },
  });
  await wind(page, 1_000);
  assert.ok(await page.$("[data-headline-hook-preview]"), "real HeadlineHookPreview rendered");
  await page.waitForSelector('[data-stat-card-preview="true"]');
  assert.ok(await page.$('[data-stat-card-preview="true"]'), "real StatCardPreview rendered on clip");

  // Item 5: plain click on headline creates ZERO undo steps; drag creates ONE undo step (drag.start + headline.set + drag.commit)
  const headBox = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-headline-hook-preview="true"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  assert.ok(headBox, "visible HeadlineHookPreview found for click & drag");
  await page.mouse.click(headBox.x, headBox.y);
  await land(page);
  assert.equal((await calls("drag.start")).length, 0, "plain press on headline makes no undo step (drag.start=0)");
  assert.equal((await calls("drag.commit")).length, 0, "plain press on headline makes no undo step (drag.commit=0)");
  assert.equal((await calls("headline.set")).length, 0, "plain press on headline does not call headline.set");

  await page.mouse.move(headBox.x, headBox.y);
  await page.mouse.down();
  await page.mouse.move(headBox.x, headBox.y + 36, { steps: 5 });
  await page.mouse.up();
  await land(page);
  assert.equal((await calls("drag.start")).length, 1, "headline drag calls drag.start once");
  assert.equal((await calls("drag.commit")).length, 1, "headline drag calls drag.commit once");
  assert.ok((await calls("headline.set")).length >= 1, "headline drag updates headline topPercent");

  // Seek past headline suppression so live V2CaptionOverlay is visible, then verify plain click vs drag
  const subTimeMs = (await now()).model.rows.captions.cards.find((c) => c.startMs >= 5_500)?.startMs ?? 6_200;
  const atSubMs = subTimeMs + 100;
  await change({ timeMs: atSubMs });
  await wind(page, atSubMs);
  await page.waitForFunction(() => {
    const el = document.querySelector<HTMLElement>(".te-stage-sub-drag > div");
    return Boolean(el && !el.classList.contains("hidden") && el.getBoundingClientRect().height > 0);
  });
  const subBox = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".te-stage-sub-drag > div");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  assert.ok(subBox, "visible subtitle overlay found for drag");
  const originalHeight = (await now()).model.subtitle.look.verticalPos;
  await page.mouse.move(subBox.x, subBox.y);
  await page.mouse.down();
  await page.mouse.move(subBox.x, subBox.y - 30, { steps: 4 });
  await page.keyboard.press("Escape");
  await page.mouse.move(subBox.x, subBox.y - 45);
  await page.mouse.up();
  await land(page);
  assert.equal((await calls("drag.cancel")).length, 1, "Escape cancels subtitle height");
  assert.equal((await now()).model.subtitle.look.verticalPos, originalHeight, "movement after Escape cannot change the height");
  assert.equal((await calls("drag.commit")).length, 1, "release after Escape does not commit");
  await page.mouse.move(subBox.x, subBox.y);
  await page.mouse.down();
  await page.mouse.move(subBox.x, subBox.y - 30, { steps: 4 });
  await page.mouse.up();
  await land(page);
  assert.equal((await calls("drag.start")).length, 3, "each subtitle drag starts once");
  assert.equal((await calls("drag.commit")).length, 2, "subtitle drag calls drag.commit once");

  // Item 6: on small clip (< 340px wide at 1024x768), subtitle box scales down with WORDS_DRAWN_AT_PX
  await page.setViewport({ width: 1024, height: 768 });
  await land(page);
  const scaleInfo = await page.evaluate(() => {
    const screen = document.querySelector<HTMLElement>(".te-stage-screen");
    const sub = document.querySelector<HTMLElement>(".te-stage-sub-drag");
    return {
      screenW: screen ? Math.round(screen.getBoundingClientRect().width) : 0,
      inlineTransform: sub?.style.transform ?? "",
      inlineWidth: sub?.style.width ?? "",
    };
  });
  assert.ok(scaleInfo.screenW > 0 && scaleInfo.screenW < 340, `1024x768 clip is narrow (${scaleInfo.screenW}px < 340px)`);
  assert.match(scaleInfo.inlineTransform, /^scale\(0\.\d+\)$/, `subtitle wrapper scales on small clip: ${scaleInfo.inlineTransform}`);
  await close();

  // Review gap: LogoOverlayPreview renders on the clip for withLogo
  const logoRun = await open("withLogo", { size: [1440, 900] });
  await wind(logoRun.page, 1_000);
  await logoRun.page.waitForSelector('[data-logo-overlay-preview="true"] img');
  const logoVisible = await logoRun.page.$eval('[data-logo-overlay-preview="true"] img', (img) => {
    const r = img.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  assert.equal(logoVisible, true, "LogoOverlayPreview img is visible on clip");
  await logoRun.close();

  // Item 9: presenter tool at 1024x768 keeps "บันทึกตำแหน่งนี้" on 1 line in poster look (no violet)
  const pres1024 = await open("presenterPlace", {
    size: [1024, 768],
    answer: ({ method, path }) => {
      if (path.startsWith("/api/avatar-presets/") && method === "GET") return { body: { layout: null } };
      if (path === "/api/heygen/preview-bg") return { body: { previewUrl: null } };
      return null;
    },
  });
  await pres1024.page.waitForSelector("[data-te-presenter-tool]");
  await land(pres1024.page);
  await shoot(pres1024.page, "frame-presenter-1024");
  const presBtnMetrics = await pres1024.page.evaluate(() => {
    const btn = [...document.querySelectorAll<HTMLButtonElement>("[data-te-presenter-tool] button")]
      .find((b) => b.textContent?.includes("บันทึกตำแหน่งนี้"));
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    const cs = getComputedStyle(btn);
    return { height: Math.round(r.height), width: Math.round(r.width), bg: cs.backgroundColor, whiteSpace: cs.whiteSpace };
  });
  assert.ok(presBtnMetrics, "presenter save button found at 1024x768");
  assert.ok(presBtnMetrics.height <= 48, `บันทึกตำแหน่งนี้ must stay on 1 line at 1024x768 (got height=${presBtnMetrics.height}px)`);
  assert.equal(presBtnMetrics.whiteSpace, "nowrap", "บันทึกตำแหน่งนี้ must not wrap");
  assert.equal(presBtnMetrics.bg, "rgb(11, 11, 11)", `presenter save button uses poster ink, not violet (got ${presBtnMetrics.bg})`);
  await pres1024.close();

  // Presenter tool: when PATCH /api/videos/jobs/:id fails, kept=false -> page says failure words instead of success
  for (const patchOk of [false, true]) {
    const run = await open("presenterPlace", {
      size: [1440, 900],
      netErrors: !patchOk,
      answer: ({ method, path }) => {
        if (path.startsWith("/api/avatar-presets/") && method === "GET") return { body: { layout: null } };
        if (path.startsWith("/api/avatar-presets/") && method === "PUT") return { body: { ok: true } };
        if (path === "/api/heygen/preview-bg") return { body: { previewUrl: null } };
        if (path === "/api/heygen/composite") return { body: { videoUrl: "/create/coffee-comic/small.mp4" } };
        if (path.startsWith("/api/videos/jobs/") && method === "PATCH") {
          return patchOk ? { body: { ok: true } } : { status: 500, body: { error: "save failed" } };
        }
        return null;
      },
    });
    await run.page.waitForSelector("[data-te-presenter-tool]");
    const saveBtn = await run.page.evaluateHandle(() =>
      [...document.querySelectorAll("[data-te-presenter-tool] button")].find((b) => b.textContent?.includes("บันทึกตำแหน่งนี้")),
    );
    await (saveBtn.asElement() as import("puppeteer").ElementHandle<Element>).click();
    await run.page.waitForFunction(() => !document.querySelector("[data-te-presenter-tool]"));
    await land(run.page);
    const placedCalls = await run.calls("presenter.placed");
    assert.equal(placedCalls.length, 1);
    assert.equal(placedCalls[0][2], patchOk, `presenter.placed kept=${patchOk}`);
    const toastWords = await run.page.$eval(".te-toast", (el) => el.textContent?.trim());
    assert.equal(toastWords, patchOk ? "ย้ายพิธีกรแล้ว" : "ที่ใหม่ยังไม่ได้ลงในไฟล์");
    await run.close();
  }
});

check("Command preview (pointsAt): hover & keyboard focus show ถ้ากด…, strike-through list, striped frame, pressed button", async () => {
  const { page, close } = await open("chosenCaption", { size: [1440, 900] });
  await wind(page, 1_000);

  const controls = await page.evaluateHandle(() => [...document.querySelectorAll(".te-cap-col button, .te-rw-input")]);
  // Hover "ลบ" command -> wait > 120ms -> preview appears
  await page.hover('[data-te-command="caption-delete"]');
  await new Promise((r) => setTimeout(r, TIMELINE.previewAfterMs + 100));
  await land(page);
  await shoot(page, "frame-preview-delete");

  assert.equal(await page.$eval("[data-te-preview-words]", (el) => el.textContent?.trim()), "ถ้ากดลบ");
  assert.ok(await page.$("[data-te-striped]"), "clip frame becomes striped during command preview");
  assert.ok(await page.$('[data-te-command="caption-delete"][data-te-will]'), "command button looks pressed");
  assert.ok(await page.$('[data-caption-id="caption-1"][data-te-preview-gone]'), "deleted caption struck through in list");
  assert.deepEqual(await firstScreen(page, true), [], "command preview firstScreen");
  assert.deepEqual(await sidewaysScroll(page), [], "command preview sidewaysScroll");
  assert.deepEqual(await pressable(page, SKIP_CLIP), [], "command preview pressable");
  assert.deepEqual(await letters(page, SKIP_CLIP), [], "command preview letters");
  assert.deepEqual(await cutOff(page, SKIP_CLIP), [], "command preview cutOff");
  assert.deepEqual(await contrast(page, SKIP_CLIP), [], "command preview contrast");

  // Move pointer away -> preview clears
  await page.mouse.move(10, 10);
  await land(page);
  assert.equal(await page.$("[data-te-preview-words]"), null);
  assert.equal(await page.$("[data-te-striped]"), null);

  assert.ok(await controls.evaluate((nodes) => nodes.length > 0 && nodes.every((node) => node.isConnected && node.getClientRects().length)),
    "the same caption controls return after the preview");
  await controls.dispose();

  // Keyboard focus on "รวมกับถัดไป" (Tab into it so :focus-visible matches)
  await page.focus('[data-te-command="caption-split"]');
  await page.keyboard.press("Tab");
  await new Promise((r) => setTimeout(r, TIMELINE.previewAfterMs + 100));
  await land(page);
  assert.equal(await page.$eval("[data-te-preview-words]", (el) => el.textContent?.trim()), "ถ้ากดรวมกับถัดไป");
  assert.ok(await page.$('[data-caption-id="caption-1"][data-te-preview-changed]'), "merged caption highlighted");
  assert.ok(await page.$('[data-caption-id="caption-2"][data-te-preview-gone]'), "next caption struck through");
  await close();
});

check("MiddleBar & PanelRail: mouse and keyboard controls, off-limits reasons, and panel border resizing", async () => {
  const { page, calls, now, close } = await open("presenterCannotHide", { size: [1440, 900] });

  // Off-limits presenter hide command stays reachable and says reason
  await page.click('[data-te-command="presenter-shown"]');
  await land(page);
  const hideReason = await page.$eval(".te-toast", (el) => el.textContent?.trim() ?? "");
  assert.ok(hideReason.length > 0, "off-limits presenter-shown says reason");

  // Undo when empty stays reachable and says reason
  await page.click('[aria-label="ย้อนกลับ"]');
  await land(page);
  assert.match(await page.$eval(".te-toast", (el) => el.textContent ?? ""), /ยังไม่มีอะไรให้ย้อน/);

  // Snap toggle, mute toggle, zoom in
  await page.click(".te-sn");
  assert.equal((await now()).model.view.snap, false);
  await page.click('[aria-label="เปิดเสียง"]');
  assert.equal((await now()).model.transport.muted, false);
  await page.click('[aria-label="ขยายเส้นเวลา"]');
  assert.ok((await now()).model.view.zoom > 0);

  // PanelRail tabs with mouse and vertical ArrowDown/ArrowUp keyboard
  await page.click('[data-te-tab="picture"]');
  assert.equal((await now()).model.panel.tab, "picture");
  await page.focus('[data-te-tab="picture"]');
  await page.keyboard.press("ArrowDown");
  assert.equal((await now()).model.panel.tab, "subtitle");
  await page.keyboard.press("ArrowUp");
  assert.equal((await now()).model.panel.tab, "picture");

  // Resize all three borders with keyboard AND pointer drag
  const listBefore = await page.$eval(".te-list", (el) => Math.round(el.getBoundingClientRect().width));
  await page.focus('[aria-label="ปรับความกว้างรายการซับ"]');
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await land(page);
  const listAfterKey = await page.$eval(".te-list", (el) => Math.round(el.getBoundingClientRect().width));
  assert.ok(listAfterKey > listBefore, `list separator ArrowRight widens list: ${listBefore} -> ${listAfterKey}`);

  const panelBefore = await page.$eval(".te-side", (el) => Math.round(el.getBoundingClientRect().width));
  await page.focus('[aria-label="ปรับความกว้างแผงเครื่องมือ"]');
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await land(page);
  const panelAfterKey = await page.$eval(".te-side", (el) => Math.round(el.getBoundingClientRect().width));
  assert.ok(panelAfterKey > panelBefore, `panel separator ArrowLeft widens panel: ${panelBefore} -> ${panelAfterKey}`);

  const lineBefore = await page.$eval(".te-line", (el) => Math.round(el.getBoundingClientRect().height));
  const sepBox = await page.$eval('[aria-label="ปรับความสูงเส้นเวลา"]', (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(sepBox.x, sepBox.y);
  await page.mouse.down();
  await page.mouse.move(sepBox.x, sepBox.y - 40, { steps: 4 });
  await page.mouse.up();
  await land(page);
  const lineAfterDrag = await page.$eval(".te-line", (el) => Math.round(el.getBoundingClientRect().height));
  assert.ok(lineAfterDrag > lineBefore, `timeline separator drag up increases height: ${lineBefore} -> ${lineAfterDrag}`);

  // Space key still belongs to TimelineEditor (toggles play when not focused via keyboard on a button)
  await page.click(".te-time");
  await page.keyboard.press("Space");
  assert.equal((await calls("transport.toggle")).length, 1);
  await close();
});

check("MoreMenu (อื่น ๆ): red dot before open, focus trap, projects open/delete, notifications error+retry, help & tours, oldLook", async () => {
  const projectList = [
    { id: "proj-1", title: "โปรเจกต์ปัจจุบัน", status: "post", updatedAt: "2026-12-29T05:00:00.000Z" },
    { id: "proj-2", title: "โปรเจกต์อื่นที่ลบได้", status: "draft", updatedAt: "2026-12-28T05:00:00.000Z" },
    { id: "proj-3", title: "โปรเจกต์กำลังเรนเดอร์", status: "rendering", updatedAt: "2026-12-29T04:00:00.000Z" },
  ];
  let deletedIds: string[] = [];
  const { page, calls, close } = await open("chosenCaption", {
    size: [1440, 900],
    answer: ({ method, path }) => {
      if (path === "/api/editor-projects" && method === "GET") {
        return { body: { projects: projectList.filter((p) => !deletedIds.includes(p.id)) } };
      }
      if (path.startsWith("/api/editor-projects/") && method === "DELETE") {
        const id = decodeURIComponent(path.split("/").pop()!);
        deletedIds = [...deletedIds, id];
        return { body: { ok: true } };
      }
      if (path === "/api/notifications" && method === "GET") {
        return {
          body: [
            { id: "n1", type: "VIDEO_COMPLETED", title: "คลิปเสร็จแล้ว", body: "พร้อมดาวน์โหลด", read: false, createdAt: "2026-12-29T05:00:00.000Z" },
          ],
        };
      }
      if (path.startsWith("/api/notifications") && (method === "PATCH" || method === "DELETE")) {
        return { body: { ok: true } };
      }
      return null;
    },
  });

  // Item 7a: unread red dot appears on "อื่น ๆ" BEFORE the menu is opened
  await page.waitForSelector(".te-mo .te-mo-dot");
  assert.ok(await page.$(".te-mo .te-mo-dot"), "unread red dot shows on อื่น ๆ before opening menu");

  await page.click(".te-mo");
  await page.waitForSelector(".te-mp");
  await shoot(page, "frame-more-menu");
  assert.deepEqual(await measureTimeline(page, { skip: SKIP_CLIP }), {}, "MoreMenu main view clean");

  // Item 2: focus trap inside MoreMenu (Tab & Shift+Tab) + focus restoration on backdrop click & Esc
  await assertModalFocusTrap(page, ".te-mp", "MoreMenu dialog");
  await page.click(".te-backdrop");
  await land(page);
  assert.equal(await page.$(".te-mp"), null, "backdrop closes MoreMenu");
  assert.match(
    await page.evaluate(() => document.activeElement?.className ?? ""),
    /te-mo/,
    "focus returns to อื่น ๆ after backdrop close",
  );

  // Reopen and verify Item 8: "วิธีใช้งาน" opens in new tab + StudioHelp guided tour links
  await page.click(".te-mo");
  await page.waitForSelector(".te-mp");
  const helpLinks = await page.$$eval(".te-mp a.te-mp-row", (links) =>
    links.map((a) => ({
      href: a.getAttribute("href"),
      target: a.getAttribute("target"),
      text: a.textContent?.trim() ?? "",
    })),
  );
  assert.ok(
    helpLinks.some((l) => l.href === "/docs" && l.target === "_blank" && l.text.includes("วิธีใช้งาน")),
    "วิธีใช้งาน opens /docs in a new tab",
  );
  assert.ok(
    helpLinks.some((l) => l.href === "/dashboard?tour=menu" && l.target === "_blank" && l.text.includes("พาชมเมนูใหม่")),
    "StudioHelp พาชมเมนูใหม่ link is in MoreMenu",
  );
  assert.ok(
    helpLinks.some((l) => l.href === "/dashboard?tour=first" && l.target === "_blank" && l.text.includes("สอนทำคลิปแรก")),
    "StudioHelp สอนทำคลิปแรก link is in MoreMenu",
  );

  // Open Projects sub-view
  const projBtn = await page.evaluateHandle(() =>
    [...document.querySelectorAll(".te-mp button")].find((b) => b.textContent?.includes("โปรเจกต์ล่าสุด")),
  );
  await (projBtn.asElement() as import("puppeteer").ElementHandle<Element>).click();
  await page.waitForSelector(".te-mp-proj-item");
  assert.deepEqual(await measureTimeline(page, { skip: SKIP_CLIP }), {}, "MoreMenu projects view clean");

  // Blocked delete says why
  await page.click('[aria-label="นำโปรเจกต์ โปรเจกต์กำลังเรนเดอร์ ออกจากรายการ"]');
  await land(page);
  assert.match(await page.$eval(".te-toast", (el) => el.textContent ?? ""), /กำลังทำงานอยู่/);

  // Delete draft project with confirmation
  await page.click('[aria-label="นำโปรเจกต์ โปรเจกต์อื่นที่ลบได้ ออกจากรายการ"]');
  await page.waitForSelector(".te-mp-confirm");
  await page.click(".te-mp-confirm .te-bt");
  await page.waitForFunction(() => !document.querySelector('[aria-label="นำโปรเจกต์ โปรเจกต์อื่นที่ลบได้ ออกจากรายการ"]'));
  assert.deepEqual(deletedIds, ["proj-2"]);

  // Review gap: clicking a project row opens it via links.openProject(id)
  const openProj3 = await page.evaluateHandle(() =>
    [...document.querySelectorAll(".te-mp-proj-open")].find((b) => b.textContent?.includes("โปรเจกต์กำลังเรนเดอร์")),
  );
  await (openProj3.asElement() as import("puppeteer").ElementHandle<Element>).click();
  await land(page);
  const openProjectCalls = await calls("links.openProject");
  assert.equal(openProjectCalls.length, 1, "clicking a project row calls links.openProject");
  assert.equal(openProjectCalls[0][1], "proj-3", "links.openProject called with clicked project id");

  // Reopen -> Notifications sub-view
  await page.click(".te-mo");
  await page.waitForSelector(".te-mp");
  const noteBtn = await page.evaluateHandle(() =>
    [...document.querySelectorAll(".te-mp button")].find((b) => b.textContent?.includes("การแจ้งเตือน")),
  );
  await (noteBtn.asElement() as import("puppeteer").ElementHandle<Element>).click();
  await page.waitForSelector(".te-mp-note-item");
  assert.deepEqual(await measureTimeline(page, { skip: SKIP_CLIP }), {}, "MoreMenu notifications view clean");

  // Back to main -> test "กลับไปหน้าตาเดิม"
  await page.click(".te-mp-back");
  const oldLookBtn = await page.evaluateHandle(() =>
    [...document.querySelectorAll(".te-mp button")].find((b) => b.textContent?.includes("กลับไปหน้าตาเดิม")),
  );
  await (oldLookBtn.asElement() as import("puppeteer").ElementHandle<Element>).click();
  assert.equal((await calls("links.oldLook")).length, 1);
  await close();

  // Item 7b: failed /api/notifications must show an error + retry button (NOT "ไม่มีการแจ้งเตือน")
  let failNotes = true;
  const errRun = await open("chosenCaption", {
    size: [1440, 900],
    netErrors: true,
    answer: ({ method, path }) => {
      if (path === "/api/notifications" && method === "GET") {
        if (failNotes) return { status: 500, body: { error: "down" } };
        return {
          body: [
            { id: "n2", type: "VIDEO_COMPLETED", title: "กลับมาแล้ว", body: "โหลดได้ปกติ", read: false, createdAt: "2026-12-29T05:00:00.000Z" },
          ],
        };
      }
      return null;
    },
  });
  await errRun.page.click(".te-mo");
  await errRun.page.waitForSelector(".te-mp");
  const errNoteBtn = await errRun.page.evaluateHandle(() =>
    [...document.querySelectorAll(".te-mp button")].find((b) => b.textContent?.includes("การแจ้งเตือน")),
  );
  await (errNoteBtn.asElement() as import("puppeteer").ElementHandle<Element>).click();
  await errRun.page.waitForSelector('.te-mp [role="alert"]');
  const errBody = await errRun.page.$eval(".te-mp-body", (el) => el.textContent ?? "");
  assert.ok(!errBody.includes("ไม่มีการแจ้งเตือน"), "failed notifications fetch must not read ไม่มีการแจ้งเตือน");
  assert.match(errBody, /ลองอีกครั้ง/, "failed notifications fetch offers retry button");

  // Retry succeeds
  failNotes = false;
  await errRun.page.click('.te-mp [role="alert"] button');
  await errRun.page.waitForSelector(".te-mp-note-item");
  assert.match(await errRun.page.$eval(".te-mp-note-item", (el) => el.textContent ?? ""), /กลับมาแล้ว/);
  await errRun.close();
});

check("Notices: listening starts only after play succeeds and ignores late answers after pause or replacement", async () => {
  const { page, change, close } = await open("spokenLength");
  const listen = ".te-notice-btn[aria-pressed]";
  const pressed = () => page.$eval(listen, (button) => button.getAttribute("aria-pressed"));
  // Control the order of answers independently of media loading.
  const audio = await page.$(".te-notice-strip audio");
  assert.ok(audio);
  const control = await audio.evaluateHandle((el) => {
    const requests: ((ok: boolean) => void)[] = [];
    el.play = () => new Promise<void>((resolve, reject) => requests.push((ok) => ok ? resolve() : reject(new Error("blocked"))));
    return (index: number, ok: boolean) => requests[index]!(ok);
  });
  const answer = async (index: number, ok: boolean) => {
    await control.evaluate((finish, i, success) => finish(i, success), index, ok);
    await land(page);
  };
  await page.click(listen);
  assert.equal(await pressed(), "false");
  await answer(0, false);
  assert.equal(await pressed(), "false");
  await page.click(listen);
  await page.click(listen);
  await answer(1, true);
  assert.equal(await pressed(), "false");
  await page.click(listen);
  await answer(2, true);
  assert.equal(await pressed(), "true");
  await page.click(listen);
  assert.equal(await pressed(), "false");
  await page.click(listen);
  await change({ desk: { notices: [] } });
  await answer(3, true);
  await change({ desk: { notices: [{ id: "spoken-length", tone: "news", words: "ฟังอีกครั้ง", listen: "/voice/sample.mp3", buttons: [], dismiss: null }] } });
  assert.equal(await pressed(), "false");
  await close();
});

check("Notices: single strip at a time, spokenLength listen, darkOpening advice, question Esc, conflict non-dismissable", async () => {
  // Two notices -> only first shown, clean layout with no overlap
  const two = await open("twoNotices", { size: [1440, 900] });
  assert.equal((await two.page.$$(".te-notice-strip")).length, 1);
  assert.match(await two.page.$eval(".te-notice-words", (el) => el.textContent ?? ""), /ไม่มีเน็ต/);
  assert.deepEqual(await measureTimeline(two.page, { main: true, skip: SKIP_CLIP }), {}, "twoNotices at 1440x900");
  await two.page.setViewport({ width: 1024, height: 768 });
  assert.deepEqual(await measureTimeline(two.page, { main: true, skip: SKIP_CLIP }), {}, "twoNotices at 1024x768");
  await two.close();

  // Spoken length notice with listen button & dismiss
  const spoken = await open("spokenLength", { size: [1280, 720] });
  assert.deepEqual(await measureTimeline(spoken.page, { main: true, skip: SKIP_CLIP }), {}, "spokenLength at 1280x720");
  await spoken.page.click('[aria-label="ปิดประกาศ"]');
  await land(spoken.page);
  assert.equal(await spoken.page.$(".te-notice-strip"), null);
  await spoken.close();

  // Dark opening advice strip
  const dark = await open("darkOpening", { size: [1440, 900] });
  assert.match(await dark.page.$eval(".te-notice-words", (el) => el.textContent ?? ""), /ภาพเปิดค่อนข้างมืด/);
  assert.deepEqual(await measureTimeline(dark.page, { main: true, skip: SKIP_CLIP }), {}, "darkOpening clean");
  await dark.close();

  // Question modal: focus trap (Tab & Shift+Tab), Esc calls no, focus returns to opener
  const q = await open("chosenCaption", { size: [1440, 900] });
  await q.page.focus(".te-go");
  await q.change({
    desk: {
      question: {
        words: "ออกจากหน้านี้ไหม",
        more: "งานที่แก้ไว้ยังไม่ได้บันทึก",
        yes: { name: "ออกเลย", run: () => {} },
        no: { name: "อยู่ต่อ", run: () => {} },
        busy: false,
      },
    },
  });
  await q.page.waitForSelector("[data-te-question]");
  assert.deepEqual(await measureTimeline(q.page, { skip: SKIP_CLIP }), {}, "question modal clean");
  await assertModalFocusTrap(q.page, "[data-te-question]", "Question modal");
  await q.page.keyboard.press("Escape");
  await land(q.page);
  assert.equal(await q.page.$("[data-te-question]"), null);
  assert.match(
    await q.page.evaluate(() => document.activeElement?.className ?? ""),
    /te-go/,
    "focus returns to opener when Question modal closes",
  );
  await q.close();

  // Also test fixture question Esc calls question.no.run
  const qFix = await open("question", { size: [1440, 900] });
  await qFix.page.keyboard.press("Escape");
  await land(qFix.page);
  assert.equal((await qFix.calls("question.no.run")).length, 1);
  assert.equal(await qFix.page.$("[data-te-question]"), null);
  await qFix.close();

  // Conflict modal: focus trap (Tab & Shift+Tab), Esc does NOT close; both buttons work & restore focus
  const c = await open("chosenCaption", { size: [1440, 900] });
  await c.page.focus(".te-go");
  await c.change({
    desk: {
      conflict: {
        mine: { name: "ฉบับในเครื่อง", changedAt: "2026-12-29T05:00:00.000Z" },
        newest: { name: "ฉบับบนระบบ", changedAt: "2026-12-29T05:05:00.000Z" },
        error: null,
        busy: null,
        refresh: null,
        keepMine: () => {},
        takeNewest: () => {},
      },
    },
  });
  await c.page.waitForSelector("[data-te-conflict]");
  assert.deepEqual(await measureTimeline(c.page, { skip: SKIP_CLIP }), {}, "conflict modal clean");
  await assertModalFocusTrap(c.page, "[data-te-conflict]", "Conflict modal");
  await c.page.keyboard.press("Escape");
  await land(c.page);
  assert.ok(await c.page.$("[data-te-conflict]"), "Escape must not dismiss conflict dialog");
  await c.page.click('[data-te-conflict] .te-bt');
  await land(c.page);
  assert.equal((await c.calls("conflict.takeNewest")).length, 1);
  assert.match(
    await c.page.evaluate(() => document.activeElement?.className ?? ""),
    /te-go/,
    "focus returns to opener when Conflict modal closes",
  );
  await c.close();

  // Review gap: "ใช้ฉบับในเครื่อง" calls conflict.keepMine
  const cMine = await open("twoVersions", { size: [1440, 900] });
  const keepMineBtn = await cMine.page.evaluateHandle(() =>
    [...document.querySelectorAll("[data-te-conflict] button")].find((b) => b.textContent?.includes("ใช้ฉบับในเครื่อง")),
  );
  await (keepMineBtn.asElement() as import("puppeteer").ElementHandle<Element>).click();
  await land(cMine.page);
  assert.equal((await cMine.calls("conflict.keepMine")).length, 1, "ใช้ฉบับในเครื่อง calls conflict.keepMine");
  await cMine.close();
});

check("Fix round 2 #1: stacked modal dialogs (drawer/MoreMenu + conflict/question), no call-stack overflow, Esc & focus return", async () => {
  const questionPayload = {
    words: "ออกจากหน้านี้ไหม",
    more: "งานที่แก้ไว้ยังไม่ได้บันทึก",
    yes: { name: "ออกเลย", run: () => {} },
    no: { name: "อยู่ต่อ", run: () => {} },
    busy: false,
  };
  const conflictPayload = {
    mine: { name: "ฉบับในเครื่อง", changedAt: "2026-12-29T05:00:00.000Z" },
    newest: { name: "ฉบับบนระบบ", changedAt: "2026-12-29T05:05:00.000Z" },
    error: null,
    busy: null,
    refresh: null,
    keepMine: () => {},
    takeNewest: () => {},
  };

  for (const base of [
    { name: "CaptionList drawer", size: [1024, 768] as const, trigger: ".te-list-toggle", selector: ".te-list-drawer" },
    { name: "MoreMenu", size: [1440, 900] as const, trigger: ".te-mo", selector: ".te-mp" },
  ]) {
    // Pair A: base dialog + question on top
    const qRun = await open("chosenCaption", { size: [base.size[0], base.size[1]] });
    await qRun.page.click(base.trigger);
    await qRun.page.waitForSelector(base.selector);
    await qRun.change({ desk: { question: questionPayload } });
    await qRun.page.waitForSelector("[data-te-question]");
    await assertModalFocusTrap(qRun.page, "[data-te-question]", `${base.name} + question`);

    // Esc closes ONLY the question; base dialog stays open and regains working focus trap
    await qRun.page.keyboard.press("Escape");
    await land(qRun.page);
    assert.equal(await qRun.page.$("[data-te-question]"), null, `${base.name} + question: Esc closes question`);
    assert.ok(await qRun.page.$(base.selector), `${base.name} + question: base dialog remains open`);
    const focusInBaseQ = await qRun.page.$eval(base.selector, (el) => el.contains(document.activeElement));
    assert.equal(focusInBaseQ, true, `${base.name} + question: focus returns into base dialog`);
    await assertModalFocusTrap(qRun.page, base.selector, `${base.name} after question closed`);
    await qRun.close();

    // Pair B: base dialog + conflict (two versions) on top
    const cRun = await open("chosenCaption", { size: [base.size[0], base.size[1]] });
    await cRun.page.click(base.trigger);
    await cRun.page.waitForSelector(base.selector);
    await cRun.change({ desk: { conflict: conflictPayload } });
    await cRun.page.waitForSelector("[data-te-conflict]");
    await shoot(cRun.page, `frame-r2-stacked-${base.size[0]}`);
    await assertModalFocusTrap(cRun.page, "[data-te-conflict]", `${base.name} + conflict`);

    // Esc on two versions closes NOTHING (neither conflict nor base dialog underneath)
    await cRun.page.keyboard.press("Escape");
    await land(cRun.page);
    assert.ok(await cRun.page.$("[data-te-conflict]"), `${base.name} + conflict: Esc must not close conflict`);
    assert.ok(await cRun.page.$(base.selector), `${base.name} + conflict: Esc must not close base dialog underneath`);

    // Closing conflict via button leaves base dialog open and working again
    await cRun.page.click("[data-te-conflict] .te-bt");
    await land(cRun.page);
    assert.equal(await cRun.page.$("[data-te-conflict]"), null, `${base.name} + conflict: button closes conflict`);
    assert.ok(await cRun.page.$(base.selector), `${base.name} + conflict: base dialog stays open`);
    const focusInBaseC = await cRun.page.$eval(base.selector, (el) => el.contains(document.activeElement));
    assert.equal(focusInBaseC, true, `${base.name} + conflict: focus returns into base dialog`);
    await assertModalFocusTrap(cRun.page, base.selector, `${base.name} after conflict closed`);
    await cRun.close();
  }

  // Out-of-order close: close caption drawer underneath conflict (via viewport widen >= 1280px) while conflict stays open
  const ooo = await open("chosenCaption", { size: [1024, 768] });
  await ooo.page.click(".te-list-toggle");
  await ooo.page.waitForSelector(".te-list-drawer");
  await ooo.change({ desk: { conflict: conflictPayload } });
  await ooo.page.waitForSelector("[data-te-conflict]");
  await ooo.page.setViewport({ width: 1440, height: 900 });
  await land(ooo.page);
  assert.equal(await ooo.page.$(".te-list-drawer"), null, "drawer unmounted out of order underneath conflict");
  await assertModalFocusTrap(ooo.page, "[data-te-conflict]", "conflict after out-of-order base close");
  await ooo.page.click("[data-te-conflict] .te-bt");
  await land(ooo.page);
  assert.equal(await ooo.page.$("[data-te-conflict]"), null);
  await ooo.close();
});

check("Fix round 2 #2, #3, #4: tenMinutes no skipped captions down/up, scroll-23 top cap above selected, thumb focus clear", async () => {
  // #2: tenMinutes at 1280x720 — press "อีก N แผ่น" until the end, then "ก่อนหน้า N แผ่น" back to start: zero skipped captions
  const ten = await open("tenMinutes", { size: [1280, 720] });
  await land(ten.page);
  const total = await ten.page.$$eval(".te-rows [data-caption-id]", (els) => els.length);
  assert.ok(total > 50, `tenMinutes has many captions (${total})`);

  const whollyVisibleIndices = () => ten.page.evaluate(() => {
    const rows = document.querySelector<HTMLElement>(".te-rows")!;
    const rowsRect = rows.getBoundingClientRect();
    const topCap = document.querySelector<HTMLElement>("[data-te-cap-up]");
    const botCap = document.querySelector<HTMLElement>("[data-te-cap-down]");
    const visibleTop = topCap ? topCap.getBoundingClientRect().bottom : rowsRect.top;
    const visibleBottom = botCap ? botCap.getBoundingClientRect().top : rowsRect.bottom;
    const items = [...rows.querySelectorAll<HTMLElement>("[data-caption-id]")];
    const seen: number[] = [];
    items.forEach((el, idx) => {
      const r = el.getBoundingClientRect();
      if (r.top >= visibleTop - 1.5 && r.bottom <= visibleBottom + 1.5) seen.push(idx);
    });
    return { seen, hasDown: Boolean(botCap), hasUp: Boolean(topCap) };
  });

  const seenDown = new Set<number>();
  let stepsDown = 0;
  while (stepsDown < 150) {
    const snap = await whollyVisibleIndices();
    snap.seen.forEach((i) => seenDown.add(i));
    if (stepsDown === 2) await shoot(ten.page, "frame-r2-tenminutes-caps");
    if (!snap.hasDown) break;
    await ten.page.click(".te-mr-bottom .te-mr-btn");
    await land(ten.page);
    stepsDown += 1;
  }
  assert.ok(stepsDown < 150, `downward paging finished in ${stepsDown} presses`);
  const missedDown = Array.from({ length: total }, (_, i) => i).filter((i) => !seenDown.has(i));
  assert.deepEqual(missedDown, [], `tenMinutes downward อีก N แผ่น skipped captions: ${missedDown.slice(0, 10)}`);

  const seenUp = new Set<number>();
  let stepsUp = 0;
  while (stepsUp < 150) {
    const snap = await whollyVisibleIndices();
    snap.seen.forEach((i) => seenUp.add(i));
    if (!snap.hasUp) break;
    await ten.page.click(".te-mr-top .te-mr-btn");
    await land(ten.page);
    stepsUp += 1;
  }
  assert.ok(stepsUp < 150, `upward paging finished in ${stepsUp} presses`);
  const missedUp = Array.from({ length: total }, (_, i) => i).filter((i) => !seenUp.has(i));
  assert.deepEqual(missedUp, [], `tenMinutes upward ก่อนหน้า N แผ่น skipped captions: ${missedUp.slice(0, 10)}`);
  await ten.close();

  // #3: chosenCaption at 1280x720 scrolled 23px — no cut row above selected, cap & number present, selected row uncovered
  const sc23 = await open("chosenCaption", { size: [1280, 720] });
  await sc23.page.evaluate(() => {
    const rows = document.querySelector<HTMLElement>(".te-rows")!;
    rows.scrollTop = 23;
    rows.dispatchEvent(new Event("scroll"));
  });
  await land(sc23.page);
  await shoot(sc23.page, "frame-r2-chosen-scroll23");
  const sc23Report = await assertNoCutCaptionRows(sc23.page, "chosenCaption 1280x720 scrolled 23px");
  assert.equal(sc23Report.up, 1, "chosenCaption scrolled 23px shows ก่อนหน้า 1 แผ่น");
  const selectedUncovered = await sc23.page.evaluate(() => {
    const topCap = document.querySelector<HTMLElement>("[data-te-cap-up]");
    const sel = document.querySelector<HTMLElement>('[data-selected="true"]');
    if (!topCap || !sel) return false;
    return sel.getBoundingClientRect().top >= topCap.getBoundingClientRect().bottom - 1;
  });
  assert.equal(selectedUncovered, true, "selected row stays completely clear below top cap at scrollTop=23");
  await sc23.close();

  // #4: shortCards at 1440x900 — picture buttons never lie partly under bottom/top cap while focused
  const thumbs = await open("shortCards", { size: [1440, 900] });
  await land(thumbs.page);
  await thumbs.page.focus('.te-rows [data-caption-id="caption-0"]');
  let checkedThumbs = 0;
  let shotThumb = false;
  for (let step = 0; step < 50; step += 1) {
    await thumbs.page.keyboard.press("Tab");
    await land(thumbs.page);
    const info = await thumbs.page.evaluate(() => {
      const rows = document.querySelector<HTMLElement>(".te-rows");
      const active = document.activeElement as HTMLElement | null;
      if (!rows || !active || !rows.contains(active)) return null;
      const ar = active.getBoundingClientRect();
      const topCap = document.querySelector<HTMLElement>("[data-te-cap-up]")?.getBoundingClientRect() ?? null;
      const botCap = document.querySelector<HTMLElement>("[data-te-cap-down]")?.getBoundingClientRect() ?? null;
      return {
        isThumb: active.classList.contains("te-cap-thumb"),
        label: active.getAttribute("aria-label") || active.innerText.slice(0, 20),
        coveredBottom: Boolean(botCap && ar.bottom > botCap.top + 1.5),
        coveredTop: Boolean(topCap && ar.top < topCap.bottom - 1.5),
      };
    });
    if (!info) break;
    if (info.isThumb) {
      checkedThumbs += 1;
      if (!shotThumb && checkedThumbs >= 2) {
        shotThumb = true;
        await shoot(thumbs.page, "frame-r2-thumb-focus");
      }
    }
    assert.equal(info.coveredBottom, false, `focused ${info.label} must not lie under bottom cap`);
    assert.equal(info.coveredTop, false, `focused ${info.label} must not lie under top cap`);
  }
  assert.ok(checkedThumbs >= 3, `verified ${checkedThumbs} picture buttons while tabbing shortCards`);
  await thumbs.close();
});

check("Fix round 2 #5: subtitle drag follows pointer 1:1 at 1440x900 and 1024x768", async () => {
  for (const [width, height] of [[1440, 900], [1024, 768]] as const) {
    const run = await open("picturesWait", { size: [width, height] });
    const subTimeMs = (await run.now()).model.rows.captions.cards.find((c) => c.startMs >= 5_500)?.startMs ?? 6_200;
    const atSubMs = subTimeMs + 100;
    await run.change({ timeMs: atSubMs });
    await wind(run.page, atSubMs);
    await run.page.waitForFunction(() => {
      const el = document.querySelector<HTMLElement>(".te-stage-sub-drag > div");
      return Boolean(el && !el.classList.contains("hidden") && el.getBoundingClientRect().height > 0);
    });
    await land(run.page);
    const before = await run.page.evaluate(() => {
      const el = document.querySelector<HTMLElement>(".te-stage-sub-drag > div")!;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    const dragPx = 60;
    await run.page.mouse.move(before.x, before.y);
    await run.page.mouse.down();
    await run.page.mouse.move(before.x, before.y - dragPx, { steps: 6 });
    await run.page.mouse.up();
    await land(run.page);
    await shoot(run.page, `frame-r2-sub-drag-${width}`);
    const after = await run.page.evaluate(() => {
      const el = document.querySelector<HTMLElement>(".te-stage-sub-drag > div")!;
      const r = el.getBoundingClientRect();
      return { y: r.top + r.height / 2 };
    });
    const movedPx = Math.round(before.y - after.y);
    assert.ok(
      Math.abs(movedPx - dragPx) <= 6,
      `subtitle drag at ${width}x${height} must track pointer 1:1 (asked ${dragPx}px, moved ${movedPx}px)`,
    );
    await run.close();
  }
});

// Keep TIMELINE_SIZES referenced for consistency
assert.ok(TIMELINE_SIZES.length === 7 && typeof everyWidth === "function");

await harness.finish();
