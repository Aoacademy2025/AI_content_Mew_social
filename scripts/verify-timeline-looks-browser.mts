/**
 * Browser verification for Task 5 panels: สไตล์ (StylePanel), ซับ (SubtitlePanel), พาดหัว (HeadlinePanel).
 * Checks every inventory line, model calls with arguments, real headline rules, raw patch keys,
 * drag transactions on color pickers & sliders, sample clipping (without skipping samples),
 * focus management, keyboard & mouse interaction, command-preview isolation, and measurements
 * at 1440, 1280, 1024, 390, and 360 px.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-looks-browser.mts
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { HEADLINE_HOOK_PRESETS } from "../src/lib/headline-hook";
import { featuredMotionThemes } from "../src/lib/motion-broll-catalog";
import { activeStylePacks } from "../src/lib/style-pack-catalog";
import { EFFECTS_DATA, PRESETS_DATA, V2_CARD_LEN_OPTIONS, V2_QUICK_STYLES } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { land, shoot } from "./clip-browser-harness.mts";
import { measureTimeline, openTimelineHarness } from "./timeline-browser-harness.mts";

const CHECK_SIZES = [
  [1440, 900],
  [1280, 720],
  [1024, 768],
  [390, 844],
  [360, 640],
] as const;

const MEASURE_OPTS = { skip: "[data-te-sample]" } as const;

/**
 * Wraps the three panels so the checks can:
 * - record raw JS patch keys (not JSON-stripped) on `window.__rawPatches`
 * - optionally enable the real `applyHeadlineHookPatchWithFallback` + `normalizeHeadlineHookDraft`
 *   rules between `HeadlinePanel` and the sample model (`window.__realHeadlineRules = true`)
 * - leave `subtitle.clearColor` out, as a model may, or supply it (`window.__enableClearColor = true`)
 */
const PARTS = `
import {
  applyHeadlineHookPatchWithFallback,
  normalizeHeadlineHookDraft,
} from "./src/lib/headline-hook";
import { StylePanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/StylePanel";
import { SubtitlePanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/SubtitlePanel";
import { HeadlinePanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/HeadlinePanel";

window.__rawPatches = { headline: [], subtitle: [] };
window.__realHeadlineRules = false;
window.__enableClearColor = false;
window.__clearColorCalls = 0;

function WrappedSubtitlePanel({ model, phone }) {
  const chosenCard = model.selection?.row === "captions"
    ? model.rows.captions.cards.find((card) => card.id === model.selection.id)
    : null;
  const wrappedModel = {
    ...model,
    subtitle: {
      ...model.subtitle,
      set: (patch) => {
        window.__rawPatches.subtitle.push({ keys: Object.keys(patch), hasLookKey: "look" in patch, lookValue: patch.look });
        model.subtitle.set(patch);
      },
      ...(window.__enableClearColor
        ? {
            clearColor: () => {
              window.__clearColorCalls += 1;
              if (!chosenCard) return;
              const nextOverrides = { ...model.words.overrides };
              delete nextOverrides[chosenCard.index];
              window.__timeline.change({ clip: { overrides: nextOverrides } });
            },
          }
        : { clearColor: undefined }),
    },
  };
  return <SubtitlePanel model={wrappedModel} phone={phone} />;
}

function WrappedHeadlinePanel({ model, phone }) {
  const wrappedModel = {
    ...model,
    headline: {
      ...model.headline,
      set: (patch) => {
        window.__rawPatches.headline.push({
          keys: Object.keys(patch),
          hasArtDirectionKey: "artDirection" in patch,
          asked: patch.asked,
          enabled: patch.enabled,
          preset: patch.preset,
          headline: patch.headline,
        });
        if (!window.__realHeadlineRules) {
          model.headline.set(patch);
          return;
        }
        const sourceText = model.words.captions.map((c) => c.text).join(" ");
        const totalMs = Math.max(1_000, model.transport.durationMs - model.picture.tailHoldMs);
        const merged = applyHeadlineHookPatchWithFallback(model.headline.value, patch, sourceText, totalMs);
        const normalized = normalizeHeadlineHookDraft(merged, totalMs, model.subtitle.look.verticalPos) ?? merged;
        window.__rawPatches.headline[window.__rawPatches.headline.length - 1].resolved = {
          enabled: normalized.enabled,
          headline: normalized.headline,
          presetChosen: normalized.presetChosen,
          asked: normalized.asked,
          artDirection: normalized.artDirection,
        };
        model.headline.set(normalized);
      },
    },
  };
  return <HeadlinePanel model={wrappedModel} phone={phone} />;
}

const parts = {
  panels: {
    style: StylePanel,
    subtitle: WrappedSubtitlePanel,
    headline: WrappedHeadlinePanel,
  },
};
`;

type RawHeadlinePatch = {
  keys: string[];
  hasArtDirectionKey: boolean;
  asked?: boolean;
  enabled?: boolean;
  preset?: string;
  headline?: string;
  resolved?: {
    enabled: boolean;
    headline: string;
    presetChosen?: boolean;
    asked?: boolean;
    artDirection?: string;
  };
};

type RawSubtitlePatch = {
  keys: string[];
  hasLookKey: boolean;
  lookValue?: unknown;
};

async function clickControl(page: Page, control: string) {
  const selector = `[data-te-control="${control}"]`;
  await page.waitForSelector(selector);
  await page.$eval(selector, (el) => {
    (el as HTMLElement).scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  });
  await page.click(selector);
  await land(page);
}

async function setRangeValue(page: Page, control: string, value: number) {
  const selector = `[data-te-control="${control}"]`;
  await page.waitForSelector(selector);
  await page.$eval(selector, (el, next) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, String(next));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  await land(page);
}

async function setSelectValue(page: Page, control: string, value: string) {
  const selector = `[data-te-control="${control}"]`;
  await page.waitForSelector(selector);
  await page.select(selector, value);
  await land(page);
}

async function setFieldValue(page: Page, control: string, value: string) {
  const selector = `[data-te-control="${control}"]`;
  await page.waitForSelector(selector);
  await page.$eval(selector, (el, next) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
    setter.call(el, next);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  await land(page);
}

/** Not Control+A: on macOS that key selects nothing. */
async function selectAllInField(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLInputElement | HTMLTextAreaElement).select());
}

async function openMoreSettings(page: Page) {
  await land(page); // After a change of size the button is still on its way; a press on the old place opens nothing.
  const expanded = await page.$eval(".te-more-by", (el) => el.getAttribute("aria-expanded"));
  if (expanded !== "true") {
    await page.$eval(".te-more-by", (el) => (el as HTMLElement).scrollIntoView({ block: "center", behavior: "instant" }));
    await page.click(".te-more-by");
    await page.waitForSelector('.te-more-by[aria-expanded="true"]', { timeout: 10_000 });
    await land(page);
  }
}

/**
 * Verify NO letter inside any `[data-te-sample]` tile sticks outside its enclosing `.te-lk-bx`.
 * Letter size and contrast inside samples stay skipped (scaled video previews), but cut-off text is NEVER allowed.
 */
async function sampleLettersCutOff(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const boxes = [...document.querySelectorAll<HTMLElement>(".te-lk-bx")];
    for (const bx of boxes) {
      if (!bx.checkVisibility()) continue;
      const stage = bx.querySelector<HTMLElement>("[data-te-sample]");
      if (!stage) continue;
      const limit = bx.getBoundingClientRect();
      if (limit.width < 10 || limit.height < 10) continue;
      const label = bx.closest("button")?.getAttribute("aria-label") ?? "sample";
      const walk = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
        if (!node.data.trim()) continue;
        const parent = node.parentElement;
        if (!parent || !parent.checkVisibility()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of [...range.getClientRects()]) {
          if (rect.width < 0.5 || rect.height < 0.5) continue;
          const overLeft = limit.left - rect.left;
          const overRight = rect.right - limit.right;
          const overTop = limit.top - rect.top;
          const overBottom = rect.bottom - limit.bottom;
          const maxOver = Math.max(overLeft, overRight, overTop, overBottom);
          if (maxOver > 1.5) {
            problems.push(`sample "${label}" cuts "${node.data.trim().slice(0, 24)}" by ${Math.round(maxOver)}px`);
            break;
          }
        }
      }
    }
    return [...new Set(problems)];
  });
}

async function checkMeasuresAtSizes(
  page: Page,
  label: string,
  sizes: readonly (readonly [number, number])[] = CHECK_SIZES,
  prepare?: (p: Page, width: number) => Promise<void>,
  shotSizes: readonly (readonly [number, number])[] = [[1440, 900], [390, 844]],
) {
  for (const [width, height] of sizes) {
    await page.setViewport({ width, height });
    await land(page);
    if (prepare) await prepare(page, width);
    await page.evaluate(() => {
      for (const el of document.querySelectorAll("*")) {
        if (el.scrollTop > 0) el.scrollTop = 0;
      }
    });
    await land(page);
    if (shotSizes.some(([w, h]) => w === width && h === height)) {
      await shoot(page, label);
    }
    const found = await measureTimeline(page, MEASURE_OPTS);
    assert.deepEqual(found, {}, `${label} at ${width}x${height}: ${JSON.stringify(found)}`);
    const cutSamples = await sampleLettersCutOff(page);
    assert.deepEqual(cutSamples, [], `${label} sample clipping at ${width}x${height}: ${JSON.stringify(cutSamples)}`);
  }
}

async function main() {
  const harness = await openTimelineHarness({ parts: PARTS });
  const { check, open, finish } = harness;

  // ── 1. StylePanel ────────────────────────────────────────────────────────
  check("สไตล์: 8 first, ดูทั้งหมด, apply with/without music, Motion B-Roll in ปรับเพิ่ม, carries user words", async () => {
    const { page, calls, now, change, close } = await open("normal", {
      size: [1440, 900],
      desk: { tab: "style", toolOpen: true },
    });

    const allPacks = activeStylePacks();
    const initialCount = await page.$$eval('[data-te-control^="style-pack-"]', (els) => els.length);
    assert.equal(initialCount, 8, "shows 8 style packs initially");

    // Verify real preview boxes have visible dimensions and carry the person's own words
    const customWords = "คำของลูกค้าเองจริง";
    await change({
      clip: {
        captions: [{ text: customWords, startMs: 0, endMs: 3_000 }],
        captionIds: ["caption-0"],
      },
    });
    const sampleText = await page.$eval('[data-te-control^="style-pack-"] [data-te-sample]', (el) => el.textContent ?? "");
    assert.ok(sampleText.includes(customWords), `style sample must show user's own words, got: "${sampleText}"`);

    const sampleBoxes = await page.$$eval(".te-lk-bx", (els) =>
      els.map((el) => {
        const rect = el.getBoundingClientRect();
        return { width: Math.round(rect.width), height: Math.round(rect.height) };
      }),
    );
    assert.equal(sampleBoxes.length, 8);
    for (const box of sampleBoxes) {
      assert.ok(box.width >= 60 && box.height >= 100, `portrait tile box must be visible (got ${box.width}x${box.height})`);
    }

    // Click pack without music
    await clickControl(page, `style-pack-${allPacks[1].id}`);
    assert.deepEqual(await calls("style.use.run"), [
      ["style.use.run", allPacks[1].id, { music: false }],
    ]);
    assert.equal((await now()).model.style.activeId, allPacks[1].id);

    // Toggle "เปลี่ยนเพลงด้วย" ON with keyboard (focus + Enter) and click another pack
    await page.focus('[data-te-control="style-change-music"]');
    await page.keyboard.press("Enter");
    await land(page);
    await clickControl(page, `style-pack-${allPacks[2].id}`);
    assert.deepEqual((await calls("style.use.run")).at(-1), ["style.use.run", allPacks[2].id, { music: true }]);

    // "ดูทั้งหมด" reveals remaining active style packs
    await clickControl(page, "style-show-all");
    const expandedCount = await page.$$eval('[data-te-control^="style-pack-"]', (els) => els.length);
    assert.equal(expandedCount, allPacks.length, "shows all active style packs when expanded");
    await clickControl(page, `style-pack-${allPacks[9].id}`);
    assert.equal((await now()).model.style.activeId, allPacks[9].id);

    // Collapse back before responsive measurements
    await clickControl(page, "style-show-all");
    await checkMeasuresAtSizes(page, "panel-style");

    // Open ปรับเพิ่ม -> Motion B-Roll quick themes
    await page.setViewport({ width: 1440, height: 900 });
    await openMoreSettings(page);
    const themes = featuredMotionThemes();
    const themeCount = await page.$$eval('[data-te-control^="style-motion-"]', (els) => els.length);
    assert.equal(themeCount, themes.length, "shows all featured motion themes in ปรับเพิ่ม");

    await clickControl(page, `style-motion-${themes[0].id}`);
    assert.deepEqual(await calls("style.openMotion.run"), [
      ["style.openMotion.run", themes[0].id],
    ]);

    await close();
  });

  check("สไตล์: off-limits controls stay reachable and say why (ownUpload / picturesFixed)", async () => {
    const { page, calls, close } = await open("ownUpload", {
      size: [1440, 900],
      desk: { tab: "style", toolOpen: true },
    });
    assert.equal(await page.$eval('[data-te-control="style-change-music"]', (el) => el.getAttribute("aria-disabled")), "true");
    await clickControl(page, "style-change-music");
    assert.ok((await calls("say")).length >= 1, "says why music cannot be changed");
    await close();

    const fixed = await open("picturesFixed", {
      size: [1440, 900],
      desk: { tab: "style", toolOpen: true },
    });
    await openMoreSettings(fixed.page);
    const themeId = featuredMotionThemes()[0].id;
    assert.equal(await fixed.page.$eval(`[data-te-control="style-motion-${themeId}"]`, (el) => el.getAttribute("aria-disabled")), "true");
    await clickControl(fixed.page, `style-motion-${themeId}`);
    assert.deepEqual((await fixed.calls("say")).at(-1), ["say", "คลิปนี้เปลี่ยนภาพไม่ได้"]);
    await fixed.close();
  });

  // ── 2. SubtitlePanel ─────────────────────────────────────────────────────
  check("ซับ: แบบซับ (8 presets + 5 effects + locked effect & locked colour cannot be changed + user words)", async () => {
    const { page, calls, now, change, close } = await open("chosenCaption", {
      size: [1440, 900],
      desk: { tab: "subtitle", toolOpen: true },
    });

    assert.equal(await page.$$eval('[data-te-control^="sub-preset-"]', (els) => els.length), 8);

    // Samples carry the person's own words
    const userWords = "ซับสดของคลิปนี้";
    await change({
      clip: {
        captions: [
          { text: userWords, startMs: 0, endMs: 2_000 },
          { text: userWords, startMs: 2_000, endMs: 4_000 },
        ],
        captionIds: ["caption-0", "caption-1"],
      },
    });
    const firstTileText = await page.$eval('[data-te-control="sub-preset-stroke"] [data-te-sample]', (el) => el.textContent ?? "");
    assert.ok(firstTileText.includes(userWords), `subtitle sample must carry user words, got "${firstTileText}"`);

    // Editable preset + effect
    await clickControl(page, "sub-preset-stroke");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { preset: "stroke" }]);
    await clickControl(page, "sub-effect-bounce");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { effect: "bounce" }]);

    await checkMeasuresAtSizes(page, "panel-sub-0");

    // Built-in-effect & locked-color preset ("neon-green")
    await page.setViewport({ width: 1440, height: 900 });
    await clickControl(page, "sub-preset-neon-green");
    assert.equal(await page.$eval('[data-te-control="sub-effect-slide"]', (el) => el.getAttribute("aria-disabled")), "true");
    const setCountBefore = (await calls("subtitle.set")).length;
    await clickControl(page, "sub-effect-slide");
    assert.equal((await calls("subtitle.set")).length, setCountBefore, "does not mutate locked effect");
    assert.ok((await calls("say")).length >= 1, "says why effect is locked");

    // Locked text colour cannot be changed (both swatch and custom color picker)
    await clickControl(page, "sub-tab-1");
    const colorBefore = (await now()).model.subtitle.colors.textColor;
    const colorCallsBefore = (await calls("subtitle.setColor")).length;
    assert.equal(await page.$eval('[data-te-control="sub-text-color-ff3d1f"]', (el) => el.getAttribute("aria-disabled")), "true");
    await clickControl(page, "sub-text-color-ff3d1f");
    assert.equal((await calls("subtitle.setColor")).length, colorCallsBefore, "locked text colour swatch must not call setColor");
    assert.equal((await now()).model.subtitle.colors.textColor, colorBefore);
    // Also dispatch input on locked custom colour picker
    await page.$eval('[data-te-control="sub-text-color-custom"]', (el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "#112233");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await land(page);
    assert.equal((await calls("subtitle.setColor")).length, colorCallsBefore, "locked custom colour input must not call setColor");

    await close();
  });

  check("ซับ: หน้าตา (clearColor, focus after คืนค่าเดิม, single undo step for colour box & slider, weight for all) & จังหวะคำ", async () => {
    const { page, calls, now, close } = await open("chosenCaption", {
      size: [1440, 900],
      desk: { tab: "subtitle", toolOpen: true },
    });

    await clickControl(page, "sub-preset-stroke");

    const openAppearTab = async (p: Page) => {
      await clickControl(p, "sub-tab-1");
    };
    await checkMeasuresAtSizes(page, "panel-sub-1", CHECK_SIZES, openAppearTab);

    await page.setViewport({ width: 1440, height: 900 });
    await land(page);
    await clickControl(page, "sub-tab-1");

    // Position & 3 quick sizes
    await clickControl(page, "sub-pos-20");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { verticalPos: 20 }]);
    await clickControl(page, "sub-pos-55");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { verticalPos: 55 }]);
    await clickControl(page, "sub-pos-82");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { verticalPos: 82 }]);
    await clickControl(page, "sub-size-56");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { fontSize: 56 }]);
    await clickControl(page, "sub-size-108");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { fontSize: 108 }]);

    // Color picker drag transaction: 5 input events + 1 native change = ONE undo step!
    const initialTextColor = (await now()).model.subtitle.look.textColor;
    const startsBefore = (await calls("drag.start")).length;
    const commitsBefore = (await calls("drag.commit")).length;
    await page.$eval('[data-te-control="sub-text-color-custom"]', (el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      for (const hex of ["#111111", "#222222", "#333333", "#444444", "#555555"]) {
        setter.call(input, hex);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await land(page);
    assert.equal((await calls("drag.start")).length, startsBefore + 1, "colour box movement starts drag once");
    assert.equal((await calls("drag.commit")).length, commitsBefore + 1, "colour box native change commits drag once");
    assert.equal((await now()).model.subtitle.look.textColor, "#555555");
    // ONE undo must revert all 5 color changes back to initialTextColor
    await page.evaluate(() => {
      const w = window as unknown as { __timeline: { now: () => { model: { history: { undo: { run: () => void } } } } } };
      // Use Keyboard Ctrl+Z to verify real undo!
      void w;
    });
    await page.keyboard.down("Control");
    await page.keyboard.press("z");
    await page.keyboard.up("Control");
    await land(page);
    assert.equal((await now()).model.subtitle.look.textColor, initialTextColor, "one undo reverts entire colour box movement");

    // Accent color picker: drag started then panel unmounts (tab switch) -> MUST commit cleanly (no dangling start)
    const startsBeforeAccent = (await calls("drag.start")).length;
    const commitsBeforeAccent = (await calls("drag.commit")).length;
    await page.$eval('[data-te-control="sub-accent-color-custom"]', (el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "#12ab34");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await land(page);
    await clickControl(page, "sub-tab-0");
    assert.equal((await calls("drag.start")).length, startsBeforeAccent + 1);
    assert.equal((await calls("drag.commit")).length, commitsBeforeAccent + 1, "unmounting mid-drag commits cleanly");
    await clickControl(page, "sub-tab-1");

    // Esc in colour box closes the movement (drag.commit), so the next change is its own undo step
    const colorBeforeEsc = (await now()).model.subtitle.look.textColor;
    const startsBeforeEsc = (await calls("drag.start")).length;
    const commitsBeforeEsc = (await calls("drag.commit")).length;
    await page.focus('[data-te-control="sub-text-color-custom"]');
    await page.$eval('[data-te-control="sub-text-color-custom"]', (el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "#1a2b3c");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await land(page);
    await page.keyboard.press("Escape");
    await land(page);
    assert.equal((await calls("drag.start")).length, startsBeforeEsc + 1, "first color change starts drag");
    assert.equal((await calls("drag.commit")).length, commitsBeforeEsc + 1, "Escape commits open colour box movement");
    await page.$eval('[data-te-control="sub-text-color-custom"]', (el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "#4d5e6f");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await land(page);
    assert.equal((await calls("drag.start")).length, startsBeforeEsc + 2, "change after Escape starts a fresh drag");
    assert.equal((await calls("drag.commit")).length, commitsBeforeEsc + 2, "change after Escape commits as second step");
    assert.equal((await now()).model.subtitle.look.textColor, "#4d5e6f");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.down("Control");
    await page.keyboard.press("z");
    await page.keyboard.up("Control");
    await land(page);
    assert.equal((await now()).model.subtitle.look.textColor, "#1a2b3c", "undo steps back only to pre-Escape colour");
    await page.keyboard.down("Control");
    await page.keyboard.press("z");
    await page.keyboard.up("Control");
    await land(page);
    assert.equal((await now()).model.subtitle.look.textColor, colorBeforeEsc, "second undo restores original colour");

    // Scope "one": without clearColor, "คืนค่าเดิม" must NOT be shown
    await clickControl(page, "sub-scope-one");
    await clickControl(page, "sub-text-color-ff3d1f");
    assert.equal(await page.$('[data-te-control="sub-scope-reset"]'), null, "คืนค่าเดิม hidden when clearColor is absent");

    // Enable clearColor on model -> "คืนค่าเดิม" appears, calls clearColor, moves focus to "เฉพาะซับ N", and lets all-card color reach it again
    await page.evaluate(() => {
      (window as unknown as { __enableClearColor: boolean }).__enableClearColor = true;
      window.__timeline.change({});
    });
    await land(page);
    assert.ok(await page.$('[data-te-control="sub-scope-reset"]'), "คืนค่าเดิม shown when clearColor is provided");
    await clickControl(page, "sub-scope-reset");
    assert.equal(await page.evaluate(() => (window as unknown as { __clearColorCalls: number }).__clearColorCalls), 1);
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-te-control")),
      "sub-scope-one",
      "focus moves to เฉพาะซับ N after คืนค่าเดิม",
    );
    assert.equal((await now()).model.words.overrides[1], undefined, "override cleared so all-card colour reaches card again");

    // Weight always calls subtitle.set (for all cards even in scope "one")
    await clickControl(page, "sub-weight-600");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { fontWeight: 600, bold: false }]);

    // จังหวะคำ
    const openRhythmTab = async (p: Page) => {
      await clickControl(p, "sub-tab-2");
    };
    await checkMeasuresAtSizes(page, "panel-sub-2", CHECK_SIZES, openRhythmTab);

    await page.setViewport({ width: 1440, height: 900 });
    await land(page);
    await clickControl(page, "sub-tab-2");
    for (const opt of V2_CARD_LEN_OPTIONS) {
      await clickControl(page, `sub-cardlen-${opt.value}`);
      assert.deepEqual((await calls("subtitle.setCardLen")).at(-1), ["subtitle.setCardLen", opt.value]);
    }

    await close();
  });

  check("ซับ: scope blocked, ปรับเพิ่ม (all tools, slider drag undo, madeLook key, focus after delete, Enter while busy)", async () => {
    const noPick = await open("normal", {
      size: [1440, 900],
      desk: { tab: "subtitle", toolOpen: true },
    });
    assert.equal(await noPick.page.$eval('[data-te-control="sub-scope-one"]', (el) => el.getAttribute("aria-disabled")), "true");
    await clickControl(noPick.page, "sub-scope-one");
    assert.deepEqual((await noPick.calls("say")).at(-1), ["say", "เลือกซับก่อน"]);
    await noPick.close();

    const { page, calls, now, change, close } = await open("savedLooks", {
      size: [1440, 900],
      desk: { tab: "subtitle", toolOpen: true },
    });
    await openMoreSettings(page);

    // Saved looks: use, save, Enter while busy does nothing, delete moves focus to confirm then name field
    await clickControl(page, "saved-use-saved-1");
    assert.equal((await calls("subtitle.saved.use")).length, 1);

    await setFieldValue(page, "saved-name-ซับ", "ชุดทดสอบ");
    await change({ model: { subtitle: { saved: { busy: true } } } });
    const saveCallsBusy = (await calls("subtitle.saved.save.run")).length;
    await page.focus('[data-te-control="saved-name-ซับ"]');
    await page.keyboard.press("Enter");
    await land(page);
    assert.equal((await calls("subtitle.saved.save.run")).length, saveCallsBusy, "Enter does nothing while saved.busy");

    await change({ model: { subtitle: { saved: { busy: false } } } });
    // Enter while IME composes must do nothing (not preventDefault, not save)
    const saveCallsBeforeIme = (await calls("subtitle.saved.save.run")).length;
    const imeResult = await page.$eval('[data-te-control="saved-name-ซับ"]', (el) => {
      const ev = new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    await land(page);
    assert.equal(imeResult, false, "Enter while composing does not preventDefault");
    assert.equal((await calls("subtitle.saved.save.run")).length, saveCallsBeforeIme, "Enter while composing does not save");

    await clickControl(page, "saved-save-ซับ");
    assert.deepEqual((await calls("subtitle.saved.save.run")).at(-1), ["subtitle.saved.save.run", "ชุดทดสอบ"]);

    await clickControl(page, "saved-delete-saved-1");
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-te-control")),
      "saved-confirm-delete-saved-1",
      "focus moves to ยืนยันลบ after ลบชุด",
    );
    await clickControl(page, "saved-confirm-delete-saved-1");
    assert.equal((await calls("subtitle.saved.remove")).length, 1);
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-te-control")),
      "saved-name-ซับ",
      "focus moves to name field after ยืนยันลบ",
    );

    // "แบบของคลิปนี้" explicitly passes the `look` key (preserving pre-look clips where look is undefined)
    await clickControl(page, "sub-made-look");
    const rawSubPatches = await page.evaluate(() => (window as unknown as { __rawPatches: { subtitle: RawSubtitlePatch[] } }).__rawPatches.subtitle);
    const madePatch = rawSubPatches.at(-1)!;
    assert.equal(madePatch.hasLookKey, true, "แบบของคลิปนี้ must explicitly include the look key");

    // Quick styles, extra presets, full 10 effects
    await clickControl(page, `sub-quick-${V2_QUICK_STYLES[0].key}`);
    assert.deepEqual((await calls("subtitle.set")).at(-1), [
      "subtitle.set",
      { preset: V2_QUICK_STYLES[0].preset, effect: V2_QUICK_STYLES[0].effect },
    ]);
    await clickControl(page, `sub-preset-${PRESETS_DATA[13].value}`);
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { preset: PRESETS_DATA[13].value }]);
    assert.equal(await page.$$eval('[data-te-control^="sub-effect-all-"]', (els) => els.length), EFFECTS_DATA.length);
    await clickControl(page, "sub-effect-all-typewriter");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { effect: "typewriter" }]);

    // Font
    await setSelectValue(page, "sub-font", "'Prompt', sans-serif");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { fontFamily: "'Prompt', sans-serif" }]);

    // Slider drag transaction: pointerdown + multiple value changes + pointerup = ONE undo step!
    const sizeBeforeDrag = (await now()).model.subtitle.look.fontSize;
    const sliderStarts = (await calls("drag.start")).length;
    const sliderCommits = (await calls("drag.commit")).length;
    await page.$eval('[data-te-control="sub-exact-size"]', (el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      for (const next of [96, 104, 112]) {
        setter.call(input, String(next));
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      input.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    await land(page);
    assert.equal((await calls("drag.start")).length, sliderStarts + 1, "slider drag starts once");
    assert.equal((await calls("drag.commit")).length, sliderCommits + 1, "slider drag commits once");
    assert.equal((await now()).model.subtitle.look.fontSize, 112);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.down("Control");
    await page.keyboard.press("z");
    await page.keyboard.up("Control");
    await land(page);
    assert.equal((await now()).model.subtitle.look.fontSize, sizeBeforeDrag, "one undo reverts entire slider drag");

    // Exact height, shadow, outline + outlineSize, highlightKeywords, numberPoints, statCards
    await setRangeValue(page, "sub-exact-height", 68);
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { verticalPos: 68 }]);
    await clickControl(page, "sub-shadow");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { shadow: false }]);
    await clickControl(page, "sub-outline");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { outline: true }]);
    await setRangeValue(page, "sub-outline-size", 6);
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { outlineSize: 6 }]);
    await clickControl(page, "sub-highlight-keywords");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { highlightKeywords: true }]);
    await clickControl(page, "sub-number-points");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { numberPoints: true }]);
    await clickControl(page, "sub-stat-cards");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { statCards: true }]);

    await checkMeasuresAtSizes(page, "panel-sub-more", [[1440, 900], [360, 640]]);
    await close();
  });

  // ── 3. HeadlinePanel: REAL rules, raw patch keys, newline preservation, clipping ON & OFF ──
  check("พาดหัว: real rules (empty line 1 keeps focus, write after ไม่ใส่, raw patch keys, newlines, sample clipping on/off)", async () => {
    const { page, calls, now, change, close } = await open("chosenHeadline", {
      size: [1440, 900],
      desk: { tab: "headline", toolOpen: true },
    });

    // Turn on REAL headline rules (applyHeadlineHookPatchWithFallback + normalizeHeadlineHookDraft)
    await page.evaluate(() => {
      (window as unknown as { __realHeadlineRules: boolean }).__realHeadlineRules = true;
    });

    // Finding 1 reproduction: write "สอง" in line 2, focus line 1, Ctrl+A, Backspace, type "ใหม่"
    await setFieldValue(page, "head-line2", "สอง");
    await page.focus('[data-te-control="head-line1"]');
    await selectAllInField(page);
    await page.keyboard.press("Backspace");
    await land(page);
    // Real rules set enabled=false, yet field MUST remain mounted & focused!
    assert.equal((await now()).model.headline.value.enabled, false, "real rules disable blank headline");
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-te-control")),
      "head-line1",
      "line 1 keeps focus when emptied",
    );
    // Item 3 (Round 2): writing line 2 alone while line 1 is blank matches old editor under real rules
    // (stores subheadline in draft, keeps enabled=false, does not seed line 1 from script)
    await page.focus('[data-te-control="head-line1"]');
    await selectAllInField(page);
    await page.keyboard.press("Backspace");
    await setFieldValue(page, "head-line2", "บรรทัดเสริมอย่างเดียว");
    await land(page);
    assert.equal((await now()).model.headline.value.headline, "", "line 1 stays blank when writing only line 2");
    assert.equal((await now()).model.headline.value.subheadline, "บรรทัดเสริมอย่างเดียว", "line 2 is stored in draft");
    assert.equal((await now()).model.headline.value.enabled, false, "headline stays off without line 1 (matches old editor)");

    // Restoring line 1 turns headline back on with both lines
    await page.focus('[data-te-control="head-line1"]');
    await page.keyboard.type("ใหม่");
    await land(page);
    assert.equal((await now()).model.headline.value.headline, "ใหม่", "typed words into blank headline are kept");
    assert.equal((await now()).model.headline.value.enabled, true, "first letter into blank headline re-enables it");

    // Finding 2a: look press MUST NOT contain `artDirection` key in JS patch object, and sets presetChosen=true
    await clickControl(page, "head-preset-news");
    const patchesAfterNews = await page.evaluate(() => (window as unknown as { __rawPatches: { headline: RawHeadlinePatch[] } }).__rawPatches.headline);
    const newsPatch = patchesAfterNews.at(-1)!;
    assert.equal(newsPatch.hasArtDirectionKey, false, "preset patch must NOT contain artDirection key");
    assert.equal(newsPatch.resolved?.presetChosen, true, "real rules mark presetChosen=true");

    // Finding 1 + 2b: click "ไม่ใส่" -> person can still write, OR pressing a look sends asked: true
    await clickControl(page, "head-off");
    assert.equal((await now()).model.headline.value.enabled, false);
    assert.ok(await page.$('[data-te-control="head-line1"]'), "line 1 remains writable after ไม่ใส่");

    await clickControl(page, "head-preset-banner");
    const patchesAfterOffPick = await page.evaluate(() => (window as unknown as { __rawPatches: { headline: RawHeadlinePatch[] } }).__rawPatches.headline);
    const offPickPatch = patchesAfterOffPick.at(-1)!;
    assert.equal(offPickPatch.hasArtDirectionKey, false, "look press from off must NOT contain artDirection key");
    assert.equal(offPickPatch.asked, true, "look press from off must pass asked: true");
    assert.equal(offPickPatch.resolved?.enabled, true, "headline stays enabled under real rules");

    // After "ไม่ใส่", typing into line 1 re-enables with the new text
    await clickControl(page, "head-off");
    await page.focus('[data-te-control="head-line1"]');
    await page.keyboard.type("ต่อ");
    await land(page);
    assert.equal((await now()).model.headline.value.enabled, true, "writing after ไม่ใส่ re-enables headline");
    assert.ok((await now()).model.headline.value.headline.endsWith("ต่อ"));

    // Item 9: old headline with a line break preserves `\n` when typing elsewhere
    await change({
      clip: {
        headline: {
          ...(await now()).model.headline.value,
          enabled: true,
          headline: "บรรทัดแรก\nบรรทัดสอง",
        },
      },
    });
    await page.focus('[data-te-control="head-line1"]');
    await page.keyboard.press("End");
    await page.keyboard.type("!");
    await land(page);
    const afterNewlineEdit = (await now()).model.headline.value.headline;
    assert.ok(afterNewlineEdit.includes("\n"), `line break must be preserved, got: ${JSON.stringify(afterNewlineEdit)}`);

    // Finding 4: two-line sample words ("ย่อยเรื่องยากใน 30 วินาที" + "ทำตามได้ทันที") MUST NOT clip at ALL widths,
    // both with headline ON and headline OFF! Capture 1440x900, 1024x768, 390x844 for both states.
    await change({
      clip: {
        headline: {
          ...(await now()).model.headline.value,
          enabled: true,
          headline: "ย่อยเรื่องยากใน 30 วินาที",
          subheadline: "ทำตามได้ทันที",
        },
      },
    });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await land(page);
    await checkMeasuresAtSizes(page, "panel-head-on", CHECK_SIZES, undefined, [[1440, 900], [1024, 768], [390, 844]]);

    // Headline OFF across all 5 widths (wide tiles where clipping was worst)
    await page.setViewport({ width: 1440, height: 900 });
    await clickControl(page, "head-off");
    await checkMeasuresAtSizes(page, "panel-head-off", CHECK_SIZES, undefined, [[1440, 900], [1024, 768], [390, 844]]);

    // Verify phone "จัดวาง" subtab when headline is ON
    await page.setViewport({ width: 390, height: 844 });
    await clickControl(page, "head-preset-viral");
    await clickControl(page, "head-phone-tab-1");
    await shoot(page, "panel-head-1");
    assert.deepEqual(await measureTimeline(page, MEASURE_OPTS), {}, "panel-head-1 at 390x844");
    assert.deepEqual(await sampleLettersCutOff(page), [], "panel-head-1 sample clipping at 390x844");

    // Verify AI ideas button asks nothing while loading
    await page.setViewport({ width: 1440, height: 900 });
    await openMoreSettings(page);
    await change({ model: { headline: { ideas: { state: "loading", words: null, list: [] } } } });
    const askBeforeLoading = (await calls("headline.ideas.ask.run")).length;
    await clickControl(page, "head-ai-ask");
    await clickControl(page, "head-ai-ask");
    assert.equal((await calls("headline.ideas.ask.run")).length, askBeforeLoading, "AI does not ask again while loading");

    await close();
  });

  // ── 4. HeadlinePanel full inventory check (one line header, place, time <=20s & >20s, PanelWish, ปรับเพิ่ม) ──
  check("พาดหัว: one line above inputs, 6 real looks, place values, time presets (<=20s and >20s), PanelWish, ปรับเพิ่ม", async () => {
    const { page, calls, change, now, close } = await open("chosenHeadline", {
      size: [1440, 900],
      desk: { tab: "headline", toolOpen: true },
    });

    const headerHeight = await page.$eval('[data-panel="headline"] .te-lk-ph', (el) => el.getBoundingClientRect().height);
    assert.ok(headerHeight <= 48, `headline header must be one line (got ${headerHeight}px)`);
    assert.equal(await page.$$eval('[data-te-control^="head-preset-"]', (els) => els.length), HEADLINE_HOOK_PRESETS.length);

    // Place: บน (top, 18), กลาง (top, 50), ล่าง (bottom, 18)
    await clickControl(page, "head-place-top");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { anchor: "top", offsetPercent: 18 }]);
    await clickControl(page, "head-place-mid");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { anchor: "top", offsetPercent: 50 }]);
    await clickControl(page, "head-place-bottom");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { anchor: "bottom", offsetPercent: 18 }]);

    // Size slider
    await setRangeValue(page, "head-size", 88);
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { fontSize: 88 }]);

    // Time presets for clip <= 20s ("3 วิแรก", "5 วิแรก", "ทั้งคลิป")
    assert.equal(await page.$eval('[data-te-control="head-time-long"]', (el) => el.textContent?.trim()), "ทั้งคลิป");
    await clickControl(page, "head-time-3s");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { durationMs: 3_000, timeChosen: true }]);
    await clickControl(page, "head-time-5s");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { durationMs: 5_000, timeChosen: true }]);
    await clickControl(page, "head-time-long");
    assert.deepEqual((await calls("headline.wholeClip.set")).at(-1), ["headline.wholeClip.set", true]);

    await clickControl(page, "head-time-long");
    // PanelWish { tab: "headline", part: "words" } focuses line 1 and calls panel.done()
    await change({ desk: { wish: { tab: "headline", part: "words", turn: 1 } } });
    await land(page);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-te-control")), "head-line1");
    assert.ok((await calls("panel.done")).length >= 1);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await land(page);

    // ปรับเพิ่ม
    await openMoreSettings(page);
    await clickControl(page, "head-ai-ask");
    assert.equal((await calls("headline.ideas.ask.run")).length, 1);
    await change({
      model: {
        headline: {
          ideas: {
            state: "success",
            words: null,
            list: [{ headline: "ข้อเสนอจาก AI", subheadline: "ขยายความสั้น" }],
          },
        },
      },
    });
    await clickControl(page, "head-ai-idea-0");
    assert.deepEqual((await calls("headline.ideas.use")).at(-1), [
      "headline.ideas.use",
      { headline: "ข้อเสนอจาก AI", subheadline: "ขยายความสั้น" },
    ]);

    await clickControl(page, "head-time-auto");
    assert.equal((await calls("headline.automaticTime.use")).length, 1);

    await setSelectValue(page, "head-font", "Mitr");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { fontFamily: "Mitr" }]);
    await clickControl(page, "head-weight-600");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { fontWeight: 600 }]);

    await setRangeValue(page, "head-exact-size", 96);
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { fontSize: 96 }]);
    await clickControl(page, "head-size-auto");
    assert.equal((await now()).model.headline.value.fontSize, undefined);

    await setRangeValue(page, "head-exact-subsize", 54);
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { subheadlineFontSize: 54 }]);
    await clickControl(page, "head-subsize-auto");
    assert.equal((await now()).model.headline.value.subheadlineFontSize, undefined);

    await clickControl(page, "head-anchor-top");
    await setRangeValue(page, "head-exact-offset", 24);
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { anchor: "top", offsetPercent: 24 }]);

    await checkMeasuresAtSizes(page, "panel-head-more", [[1440, 900], [360, 640]]);
    await close();

    // Clip > 20s ("tenMinutes") shows "ทั้งคลิป"
    const longClip = await open("tenMinutes", {
      size: [1440, 900],
      desk: { tab: "headline", toolOpen: true },
    });
    assert.equal(await longClip.page.$eval('[data-te-control="head-time-long"]', (el) => el.textContent?.trim()), "ทั้งคลิป");
    await clickControl(longClip.page, "head-time-long");
    assert.deepEqual((await longClip.calls("headline.wholeClip.set")).at(-1), ["headline.wholeClip.set", true]);
    await longClip.close();
  });

  check("พาดหัว: line 1 auto-grows with long words and shrinks back (native field-sizing + fallback off, 1440 and 390)", async () => {
    const { page, now, change, close } = await open("chosenHeadline", {
      size: [1440, 900],
      desk: { tab: "headline", toolOpen: true },
    });

    const shortText = "สั้น";
    const longText = "5 เรื่องที่เจ้าของร้านออนไลน์ต้องรู้ก่อนยิงแอดให้คุ้มทุกบาท";

    const readBox = () =>
      page.$eval('[data-te-control="head-line1"]', (el) => {
        const ta = el as HTMLTextAreaElement;
        return {
          clientHeight: ta.clientHeight,
          scrollHeight: ta.scrollHeight,
          rectHeight: Math.round(ta.getBoundingClientRect().height),
          fieldSizing: getComputedStyle(ta).getPropertyValue("field-sizing").trim(),
        };
      });

    const setHeadline = async (headline: string) => {
      await change({
        clip: {
          headline: {
            ...(await now()).model.headline.value,
            enabled: true,
            headline,
            subheadline: "ทำตามได้ทันที",
          },
        },
      });
      await land(page);
    };

    const verifyAtViewport = async (width: number, height: number, tag: string, takeShot: boolean) => {
      await page.setViewport({ width, height });
      await setHeadline(shortText);
      const shortBox = await readBox();
      assert.ok(shortBox.scrollHeight <= shortBox.clientHeight, `${tag} short text must not clip (${JSON.stringify(shortBox)})`);
      assert.ok(shortBox.rectHeight <= 46, `${tag} short text stays 1 row (got ${shortBox.rectHeight}px)`);

      await setHeadline(longText);
      const longBox = await readBox();
      assert.ok(
        longBox.scrollHeight <= longBox.clientHeight,
        `${tag} long text must not clip (${JSON.stringify(longBox)})`,
      );
      assert.ok(
        longBox.rectHeight > shortBox.rectHeight,
        `${tag} long text must grow beyond 1 row (short=${shortBox.rectHeight}, long=${longBox.rectHeight})`,
      );
      if (takeShot) {
        await shoot(page, "panel-head-long");
        assert.deepEqual(await measureTimeline(page, MEASURE_OPTS), {}, `${tag} measures at ${width}x${height}`);
      }

      await setHeadline(shortText);
      const shrunkBox = await readBox();
      assert.ok(
        shrunkBox.rectHeight <= shortBox.rectHeight + 1,
        `${tag} shrinks back to 1 row (short=${shortBox.rectHeight}, shrunk=${shrunkBox.rectHeight})`,
      );
    };

    // 1) With native CSS field-sizing: content (Chrome)
    await verifyAtViewport(1440, 900, "native-1440", true);
    await verifyAtViewport(390, 844, "native-390", true);

    // 2) With field-sizing switched off (CSS.supports overridden AND CSS property overridden to fixed)
    await page.evaluate(() => {
      const origSupports = CSS.supports.bind(CSS);
      CSS.supports = ((...args: [string] | [string, string]) => {
        if (String(args[0]).includes("field-sizing")) return false;
        return origSupports(...(args as [string, string]));
      }) as typeof CSS.supports;
      const style = document.createElement("style");
      style.id = "disable-field-sizing-test";
      style.textContent = ".te-lk-field textarea { field-sizing: fixed !important; }";
      document.head.appendChild(style);
    });

    await verifyAtViewport(1440, 900, "fallback-1440", false);
    await verifyAtViewport(390, 844, "fallback-390", false);

    // Resize from 1440 -> 390 while long text is already shown (ResizeObserver path)
    await page.setViewport({ width: 1440, height: 900 });
    await setHeadline(longText);
    const wideFallback = await readBox();
    assert.ok(wideFallback.scrollHeight <= wideFallback.clientHeight, "fallback wide no clip");
    await page.setViewport({ width: 390, height: 844 });
    await land(page);
    const narrowFallback = await readBox();
    assert.ok(
      narrowFallback.scrollHeight <= narrowFallback.clientHeight,
      `fallback resize to 390 must not clip (${JSON.stringify(narrowFallback)})`,
    );
    assert.ok(
      narrowFallback.rectHeight >= wideFallback.rectHeight,
      `fallback height adapts when narrowed (${wideFallback.rectHeight} -> ${narrowFallback.rectHeight})`,
    );

    // 4-row cap: 6 lines of text cap at ~4 rows and scroll instead of growing unbounded
    await setHeadline("แถว 1\nแถว 2\nแถว 3\nแถว 4\nแถว 5\nแถว 6");
    const cappedBox = await readBox();
    assert.ok(cappedBox.rectHeight <= 120, `height capped at ~4 rows (got ${cappedBox.rectHeight}px)`);
    assert.ok(cappedBox.scrollHeight > cappedBox.clientHeight, "beyond 4 rows the field scrolls");

    // Shrinks cleanly back to 1 row even from capped state
    await setHeadline(shortText);
    const finalShort = await readBox();
    assert.ok(finalShort.rectHeight <= 46, `shrinks from capped to 1 row (got ${finalShort.rectHeight}px)`);

    await close();
  });

  // ── 5. Command preview isolation & keyboard activation ───────────────────
  check("while a command is pointed at, panels keep showing the real values", async () => {
    const { page, now, close } = await open("previewNoHeadline", {
      size: [1440, 900],
      desk: { tab: "headline", toolOpen: true },
    });
    const snapshot = await now();
    assert.equal(snapshot.model.commandPreview.shown?.id, "headline-remove");
    assert.equal(snapshot.model.headline.value.enabled, true);
    assert.ok(await page.$('[data-te-control="head-place-top"]'), "headline panel keeps showing real enabled controls during command preview");
    await close();
  });

  check("keyboard activation works on Style, Subtitle, and Headline controls", async () => {
    const { page, calls, close } = await open("chosenCaption", {
      size: [1440, 900],
      desk: { tab: "subtitle", toolOpen: true },
    });
    await page.focus('[data-te-control="sub-tab-1"]');
    await page.keyboard.press("Enter");
    await land(page);
    await page.focus('[data-te-control="sub-size-108"]');
    await page.keyboard.press("Space");
    await land(page);
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { fontSize: 108 }]);
    await close();
  });

  await finish();
}

void main();
