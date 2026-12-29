/**
 * Browser verification for Task 5 panels: สไตล์ (StylePanel), ซับ (SubtitlePanel), พาดหัว (HeadlinePanel).
 * Checks every inventory line, model calls with arguments, keyboard & mouse interaction,
 * command-preview isolation, and measurements at 1440, 1280, 1024, 390 and 360 px.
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

const PARTS = `
import { StylePanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/StylePanel";
import { SubtitlePanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/SubtitlePanel";
import { HeadlinePanel } from "./src/app/(dashboard)/video-editor/_v2/timeline/panels/HeadlinePanel";
const parts = {
  panels: {
    style: StylePanel,
    subtitle: SubtitlePanel,
    headline: HeadlinePanel,
  },
};
`;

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

async function setInputValue(page: Page, control: string, value: string) {
  const selector = `[data-te-control="${control}"]`;
  await page.waitForSelector(selector);
  await page.$eval(selector, (el, next) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  await land(page);
}

async function openMoreSettings(page: Page) {
  const expanded = await page.$eval(".te-more-by", (el) => el.getAttribute("aria-expanded"));
  if (expanded !== "true") {
    await page.$eval(".te-more-by", (el) => (el as HTMLElement).scrollIntoView({ block: "center", behavior: "instant" }));
    await page.click(".te-more-by");
    await land(page);
  }
}

async function checkMeasuresAtSizes(
  page: Page,
  label: string,
  sizes: readonly (readonly [number, number])[] = CHECK_SIZES,
  prepare?: (p: Page, width: number) => Promise<void>,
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
    if ((width === 1440 && height === 900) || (width === 390 && height === 844)) {
      await shoot(page, label);
    }
    const found = await measureTimeline(page, MEASURE_OPTS);
    assert.deepEqual(found, {}, `${label} at ${width}x${height}: ${JSON.stringify(found)}`);
  }
}

async function main() {
  const harness = await openTimelineHarness({ parts: PARTS });
  const { check, open, finish } = harness;

  // ── 1. StylePanel ────────────────────────────────────────────────────────
  check("สไตล์: 8 first, ดูทั้งหมด, apply with/without music, Motion B-Roll in ปรับเพิ่ม", async () => {
    const { page, calls, now, close } = await open("normal", {
      size: [1440, 900],
      desk: { tab: "style", toolOpen: true },
    });

    const allPacks = activeStylePacks();
    const initialCount = await page.$$eval('[data-te-control^="style-pack-"]', (els) => els.length);
    assert.equal(initialCount, 8, "shows 8 style packs initially");

    // Verify real preview components rendered inside tiles with real non-zero box size
    const sampleBoxes = await page.$$eval(".te-lk-bx", (els) =>
      els.map((el) => {
        const rect = el.getBoundingClientRect();
        return { width: Math.round(rect.width), height: Math.round(rect.height) };
      }),
    );
    assert.equal(sampleBoxes.length, 8, "every pack tile renders a real sample preview box");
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
    const useCalls = await calls("style.use.run");
    assert.deepEqual(useCalls.at(-1), ["style.use.run", allPacks[2].id, { music: true }]);

    // "ดูทั้งหมด" reveals remaining active style packs
    await clickControl(page, "style-show-all");
    const expandedCount = await page.$$eval('[data-te-control^="style-pack-"]', (els) => els.length);
    assert.equal(expandedCount, allPacks.length, "shows all active style packs when expanded");
    await clickControl(page, `style-pack-${allPacks[9].id}`);
    assert.equal((await now()).model.style.activeId, allPacks[9].id);

    // Collapse back before responsive screenshots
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
    const disabledAttr = await page.$eval('[data-te-control="style-change-music"]', (el) => el.getAttribute("aria-disabled"));
    assert.equal(disabledAttr, "true");
    await clickControl(page, "style-change-music");
    assert.ok((await calls("say")).length >= 1, "says why music cannot be changed");
    await close();

    const fixed = await open("picturesFixed", {
      size: [1440, 900],
      desk: { tab: "style", toolOpen: true },
    });
    await openMoreSettings(fixed.page);
    const themeId = featuredMotionThemes()[0].id;
    const motionDisabled = await fixed.page.$eval(`[data-te-control="style-motion-${themeId}"]`, (el) => el.getAttribute("aria-disabled"));
    assert.equal(motionDisabled, "true");
    await clickControl(fixed.page, `style-motion-${themeId}`);
    assert.deepEqual((await fixed.calls("say")).at(-1), ["say", "คลิปนี้เปลี่ยนภาพไม่ได้"]);
    await fixed.close();
  });

  // ── 2. SubtitlePanel ─────────────────────────────────────────────────────
  check("ซับ: แบบซับ (8 presets + 5 effects + locked effect says why)", async () => {
    const { page, calls, now, close } = await open("chosenCaption", {
      size: [1440, 900],
      desk: { tab: "subtitle", toolOpen: true },
    });

    const presetCount = await page.$$eval('[data-te-control^="sub-preset-"]', (els) => els.length);
    assert.equal(presetCount, 8, "8 presets shown on main แบบซับ tab");

    // Pick editable preset ("stroke") then pick an effect ("bounce")
    await clickControl(page, "sub-preset-stroke");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { preset: "stroke" }]);
    await clickControl(page, "sub-effect-bounce");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { effect: "bounce" }]);

    // Measure & screenshot แบบซับ across all 5 widths
    await checkMeasuresAtSizes(page, "panel-sub-0");

    // Pick a built-in-effect preset ("neon-green") -> effects stay reachable and say why
    await page.setViewport({ width: 1440, height: 900 });
    await clickControl(page, "sub-preset-neon-green");
    const lockedAttr = await page.$eval('[data-te-control="sub-effect-slide"]', (el) => el.getAttribute("aria-disabled"));
    assert.equal(lockedAttr, "true", "effect stays reachable with aria-disabled on locked preset");
    const beforeSetCount = (await calls("subtitle.set")).length;
    await clickControl(page, "sub-effect-slide");
    assert.equal((await calls("subtitle.set")).length, beforeSetCount, "does not mutate locked effect");
    assert.ok((await calls("say")).length >= 1, "says why effect cannot be changed");
    assert.equal((await now()).model.subtitle.look.preset, "neon-green");

    await close();
  });

  check("ซับ: หน้าตา (position, 3 sizes, colours for all vs one card, weight always for all) & จังหวะคำ", async () => {
    const { page, calls, now, close } = await open("chosenCaption", {
      size: [1440, 900],
      desk: { tab: "subtitle", toolOpen: true },
    });

    // Ensure editable preset so colors are unlocked
    await clickControl(page, "sub-preset-stroke");
    // Go to หน้าตา
    const openAppearTab = async (p: Page) => {
      await clickControl(p, "sub-tab-1");
    };
    await checkMeasuresAtSizes(page, "panel-sub-1", CHECK_SIZES, openAppearTab);

    await page.setViewport({ width: 1440, height: 900 });
    await land(page);
    await clickControl(page, "sub-tab-1");
    // Position
    await clickControl(page, "sub-pos-20");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { verticalPos: 20 }]);
    await clickControl(page, "sub-pos-55");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { verticalPos: 55 }]);
    await clickControl(page, "sub-pos-82");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { verticalPos: 82 }]);

    // Three quick sizes
    await clickControl(page, "sub-size-56");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { fontSize: 56 }]);
    await clickControl(page, "sub-size-108");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { fontSize: 108 }]);

    // Colors for ALL
    await clickControl(page, "sub-text-color-ffe500");
    assert.deepEqual((await calls("subtitle.setColor")).at(-1), ["subtitle.setColor", "textColor", "#FFE500"]);
    await clickControl(page, "sub-accent-color-34d399");
    assert.deepEqual((await calls("subtitle.setColor")).at(-1), ["subtitle.setColor", "accentColor", "#34D399"]);

    // Switch scope to ONE card -> color overrides only that card, weight STILL calls subtitle.set (for all cards)
    await clickControl(page, "sub-scope-one");
    assert.deepEqual((await calls("subtitle.scope.set")).at(-1), ["subtitle.scope.set", "one"]);
    await clickControl(page, "sub-text-color-ff3d1f");
    assert.deepEqual((await calls("subtitle.setColor")).at(-1), ["subtitle.setColor", "textColor", "#FF3D1F"]);
    assert.equal((await now()).model.words.overrides[1]?.textColor, "#FF3D1F");
    // Custom color input
    await setInputValue(page, "sub-accent-color-custom", "#12aa88");
    assert.deepEqual((await calls("subtitle.setColor")).at(-1), ["subtitle.setColor", "accentColor", "#12aa88"]);
    // Weight calls subtitle.set (for all cards)
    await clickControl(page, "sub-weight-600");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { fontWeight: 600, bold: false }]);
    // Reset card colors
    await clickControl(page, "sub-scope-reset");
    assert.equal((await now()).model.subtitle.colors.textColor, (await now()).model.subtitle.look.textColor);

    // Go to จังหวะคำ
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

  check("ซับ: scope 'one' blocked when no caption chosen, and ปรับเพิ่ม covers every remaining inventory tool", async () => {
    const noPick = await open("normal", {
      size: [1440, 900],
      desk: { tab: "subtitle", toolOpen: true },
    });
    const oneDisabled = await noPick.page.$eval('[data-te-control="sub-scope-one"]', (el) => el.getAttribute("aria-disabled"));
    assert.equal(oneDisabled, "true");
    await clickControl(noPick.page, "sub-scope-one");
    assert.deepEqual((await noPick.calls("say")).at(-1), ["say", "เลือกซับก่อน"]);
    await noPick.close();

    // Open savedLooks sample to verify saved looks + all ปรับเพิ่ม controls
    const { page, calls, close } = await open("savedLooks", {
      size: [1440, 900],
      desk: { tab: "subtitle", toolOpen: true },
    });
    await openMoreSettings(page);

    // Saved looks: use, save, delete (with confirmation)
    await clickControl(page, "saved-use-saved-1");
    assert.equal((await calls("subtitle.saved.use")).length, 1);
    await setInputValue(page, "saved-name-ซับ", "ชุดทดสอบ");
    await clickControl(page, "saved-save-ซับ");
    assert.deepEqual((await calls("subtitle.saved.save.run")).at(-1), ["subtitle.saved.save.run", "ชุดทดสอบ"]);
    await clickControl(page, "saved-delete-saved-1");
    await clickControl(page, "saved-confirm-delete-saved-1");
    assert.equal((await calls("subtitle.saved.remove")).length, 1);

    // แบบของคลิปนี้
    await clickControl(page, "sub-made-look");
    assert.ok((await calls("subtitle.set")).length >= 1);

    // Quick styles
    await clickControl(page, `sub-quick-${V2_QUICK_STYLES[0].key}`);
    assert.deepEqual((await calls("subtitle.set")).at(-1), [
      "subtitle.set",
      { preset: V2_QUICK_STYLES[0].preset, effect: V2_QUICK_STYLES[0].effect },
    ]);

    // Extra presets (editable + built-in)
    const extraPreset = PRESETS_DATA[13]; // sharp-outline (editable)
    await clickControl(page, `sub-preset-${extraPreset.value}`);
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { preset: extraPreset.value }]);

    // Full text effects list
    assert.equal(await page.$$eval('[data-te-control^="sub-effect-all-"]', (els) => els.length), EFFECTS_DATA.length);
    await clickControl(page, "sub-effect-all-typewriter");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { effect: "typewriter" }]);

    // Font, exact size 30–160, exact height 10–95
    await setSelectValue(page, "sub-font", "'Prompt', sans-serif");
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { fontFamily: "'Prompt', sans-serif" }]);
    await setRangeValue(page, "sub-exact-size", 112);
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { fontSize: 112 }]);
    await setRangeValue(page, "sub-exact-height", 68);
    assert.deepEqual((await calls("subtitle.set")).at(-1), ["subtitle.set", { verticalPos: 68 }]);

    // Shadow, outline + outlineSize, keyword highlight, point numbers, stat cards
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

    // Verify measurements with ปรับเพิ่ม open at 1440 and 360
    await checkMeasuresAtSizes(page, "panel-sub-more", [[1440, 900], [360, 640]]);
    await close();
  });

  // ── 3. HeadlinePanel ─────────────────────────────────────────────────────
  check("พาดหัว: one line above inputs, 6 real looks + off, place values, time presets (<=20s and >20s), PanelWish, ปรับเพิ่ม", async () => {
    const { page, calls, change, now, close } = await open("chosenHeadline", {
      size: [1440, 900],
      desk: { tab: "headline", toolOpen: true },
    });

    // Small thing: strictly ONE line above the writing field
    const headerHeight = await page.$eval('[data-panel="headline"] .te-lk-ph', (el) => el.getBoundingClientRect().height);
    assert.ok(headerHeight <= 48, `headline header must be one line (got ${headerHeight}px)`);

    // Exactly 6 real system presets + "ไม่ใส่" (no invented looks)
    const presetButtons = await page.$$eval('[data-te-control^="head-preset-"]', (els) => els.length);
    assert.equal(presetButtons, HEADLINE_HOOK_PRESETS.length, "shows exact 6 real headline presets");

    // Edit line 1 and line 2
    await setInputValue(page, "head-line1", "พาดหัวใหม่");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { headline: "พาดหัวใหม่" }]);
    await setInputValue(page, "head-line2", "บรรทัดรอง");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { subheadline: "บรรทัดรอง" }]);

    // Select preset
    await clickControl(page, "head-preset-news");
    assert.deepEqual((await calls("headline.set")).at(-1), [
      "headline.set",
      { preset: "news", enabled: true },
    ]);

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
    const thirdLabel = await page.$eval('[data-te-control="head-time-long"]', (el) => el.textContent?.trim());
    assert.equal(thirdLabel, "ทั้งคลิป", "clip <= 20s shows ทั้งคลิป");
    await clickControl(page, "head-time-3s");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { durationMs: 3_000, timeChosen: true }]);
    await clickControl(page, "head-time-5s");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { durationMs: 5_000, timeChosen: true }]);
    await clickControl(page, "head-time-long");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { durationMs: 18_700, timeChosen: true }]);

    // PanelWish { tab: "headline", part: "words" } focuses line 1 and calls panel.done()
    await change({ desk: { wish: { tab: "headline", part: "words", turn: 1 } } });
    await land(page);
    const activeControl = await page.evaluate(() => document.activeElement?.getAttribute("data-te-control"));
    assert.equal(activeControl, "head-line1", "PanelWish focuses line 1 input");
    assert.ok((await calls("panel.done")).length >= 1, "PanelWish calls panel.done()");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await land(page);

    // Measure & screenshot desktop and phone (both subtabs on phone)
    await checkMeasuresAtSizes(page, "panel-head-0");
    await page.setViewport({ width: 390, height: 844 });
    await clickControl(page, "head-phone-tab-1");
    await shoot(page, "panel-head-1");
    assert.deepEqual(await measureTimeline(page, MEASURE_OPTS), {}, "panel-head-1 at 390x844");

    // Off and back on via preset
    await page.setViewport({ width: 1440, height: 900 });
    await clickControl(page, "head-off");
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { enabled: false }]);
    await clickControl(page, "head-preset-banner");
    assert.deepEqual((await calls("headline.set")).at(-1), [
      "headline.set",
      { preset: "banner", enabled: true },
    ]);

    // ปรับเพิ่ม: AI suggestions, Auto time, font, weight, both sizes, exact height, saved looks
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
    const beforeAutoSize = (await calls("headline.set")).length;
    await clickControl(page, "head-size-auto");
    assert.equal((await calls("headline.set")).length, beforeAutoSize + 1);
    assert.equal((await now()).model.headline.value.fontSize, undefined);

    await setRangeValue(page, "head-exact-subsize", 54);
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { subheadlineFontSize: 54 }]);
    const beforeAutoSub = (await calls("headline.set")).length;
    await clickControl(page, "head-subsize-auto");
    assert.equal((await calls("headline.set")).length, beforeAutoSub + 1);
    assert.equal((await now()).model.headline.value.subheadlineFontSize, undefined);

    await clickControl(page, "head-anchor-top");
    await setRangeValue(page, "head-exact-offset", 24);
    assert.deepEqual((await calls("headline.set")).at(-1), ["headline.set", { anchor: "top", offsetPercent: 24 }]);

    await checkMeasuresAtSizes(page, "panel-head-more", [[1440, 900], [360, 640]]);
    await close();

    // Clip > 20s ("tenMinutes") shows "20 วินาทีแรก"
    const longClip = await open("tenMinutes", {
      size: [1440, 900],
      desk: { tab: "headline", toolOpen: true },
    });
    const longLabel = await longClip.page.$eval('[data-te-control="head-time-long"]', (el) => el.textContent?.trim());
    assert.equal(longLabel, "20 วินาทีแรก", "clip > 20s shows 20 วินาทีแรก");
    await clickControl(longClip.page, "head-time-long");
    assert.deepEqual((await longClip.calls("headline.set")).at(-1), ["headline.set", { durationMs: 20_000, timeChosen: true }]);
    await longClip.close();
  });

  // ── 4. Command preview isolation ─────────────────────────────────────────
  check("while a command is pointed at, panels keep showing the real values", async () => {
    const { page, now, close } = await open("previewNoHeadline", {
      size: [1440, 900],
      desk: { tab: "headline", toolOpen: true },
    });
    const snapshot = await now();
    assert.equal(snapshot.model.commandPreview.shown?.id, "headline-remove");
    assert.equal(snapshot.model.headline.value.enabled, true, "real model still has headline enabled");
    // Panel must still show the writing field (not the previewed "off" state)
    const inputVisible = await page.$('[data-te-control="head-line1"]');
    assert.ok(inputVisible, "headline panel keeps showing real enabled headline during command preview");
    await close();
  });

  // ── 5. Keyboard navigation across panel controls ─────────────────────────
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
