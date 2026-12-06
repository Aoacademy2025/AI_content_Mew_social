#!/usr/bin/env tsx
/**
 * HERO-160 Verification Harness:
 * 1. Thai loanword seed (`ฮู้ด`) prevents ICU mid-word split on `ใต้ฮู้ด` (`ใต้ | ฮู้ | ด`).
 * 2. HeadlineHook safe-zone boundary clamping passes active `subtitleVerticalPos` on render,
 *    durable export enqueue, and Story Film editorial boundaries.
 * 3. Web editor caption builders enforce `enforceCardLineBudget` with active `subFontSize`.
 * 4. Daily clip quality audit eliminates `Number(null) === 0` subtitle position false-positive
 *    and excludes procedural `motion://` beats & non-overlapping `clipOffset` slices from
 *    `broll_repeated_asset` while continuing to flag overlapping repeats.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fitsCardLineBudget } from "../src/lib/card-line-budget";
import {
  HEADLINE_HOOK_HALF_HEIGHT_PERCENT,
  SUBTITLE_BAND_HALF_HEIGHT_PERCENT,
} from "../src/lib/headline-hook";
import { lintClipSample } from "../src/lib/ops-clip-quality-audit";
import {
  parseStoryFilmEditorialConfig,
  storyFilmSubtitleDesign,
  validateStoryFilmEditorialConfig,
} from "../src/lib/story-film-editorial";
import { THAI_LOANWORDS } from "../src/lib/thai-loanwords";
import { enforceCardLineBudget, tokenizeWords } from "../src/lib/tts-timing";

let passed = 0;
function check(name: string, condition: boolean, detail?: string): void {
  if (!condition) {
    throw new Error(`FAIL: ${name}${detail ? ` (${detail})` : ""}`);
  }
  passed += 1;
  console.log(`  PASS: ${name}`);
}

async function main(): Promise<void> {
  console.log("=== HERO-160 Daily Clip Quality Fixes Verification ===\n");

  console.log("[1] Thai Loanword Seed (`ฮู้ด` & `ไฮไลต์`)");
  {
    check("THAI_LOANWORDS includes ฮู้ด", THAI_LOANWORDS.includes("ฮู้ด"));
    check("THAI_LOANWORDS includes ไฮไลต์", THAI_LOANWORDS.includes("ไฮไลต์"));

    const tokens = tokenizeWords("ใต้ฮู้ดมีระบบใหม่ให้ดูไฮไลต์").map((t) => t.word);
    check(
      "tokenizeWords keeps ฮู้ด intact without splitting into ฮู้ | ด",
      tokens.includes("ฮู้ด") && !tokens.includes("ฮู้") && !tokens.includes("ด"),
      `tokens=${JSON.stringify(tokens)}`,
    );
    check(
      "tokenizeWords keeps ไฮไลต์ intact",
      tokens.includes("ไฮไลต์"),
      `tokens=${JSON.stringify(tokens)}`,
    );
  }

  console.log("\n[2] HeadlineHook Safe-Zone Clamping Across Save/Export/Render Boundaries");
  {
    const minSeparation = HEADLINE_HOOK_HALF_HEIGHT_PERCENT + SUBTITLE_BAND_HALF_HEIGHT_PERCENT; // 19%
    const editorial = parseStoryFilmEditorialConfig(
      {
        subtitlesEnabled: true,
        subtitleMode: "sentence",
        subtitleStylePreset: "stroke",
        subtitleTextEffect: "pop",
        subtitlePosition: "top", // POSITION_TOP_PERCENT.top = 12%
        subtitleFontFamily: "Kanit",
        subtitleFontSize: 72,
        subtitleFontWeight: 700,
        headlineHook: {
          enabled: true,
          headline: "ทดสอบพาดหัวไม่ชนซับด้านบน",
          durationMs: 3000,
          preset: "banner",
          anchor: "top",
          offsetPercent: 20, // overlaps top subtitle band (12%) if subtitleVerticalPos is omitted!
        },
        textOverlays: [],
      },
      30_000,
    );
    const subPosTop = storyFilmSubtitleDesign(editorial).positionTopPercent;
    check(
      "parseStoryFilmEditorialConfig pushes anchored headline clear of top subtitle band",
      Math.abs(editorial.headlineHook.topPercent - subPosTop) >= minSeparation,
      `topPercent=${editorial.headlineHook.topPercent}, subPosTop=${subPosTop}`,
    );

    const validated = validateStoryFilmEditorialConfig(editorial, 30_000);
    check(
      "validateStoryFilmEditorialConfig preserves subtitle-band clearance",
      Math.abs(validated.headlineHook.topPercent - subPosTop) >= minSeparation,
      `topPercent=${validated.headlineHook.topPercent}, subPosTop=${subPosTop}`,
    );

    const renderRouteSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/api/videos/render/route.ts"),
      "utf8",
    );
    check(
      "render/route.ts passes headlineSubtitleVerticalPos to normalizeHeadlineHook",
      /normalizeHeadlineHook\(\s*rawHeadlineHook\s*,\s*headlineDurationMs\s*,\s*headlineSubtitleVerticalPos\s*\)/.test(
        renderRouteSrc,
      ),
    );

    const exportEnqueueSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/lib/editor-export-enqueue.ts"),
      "utf8",
    );
    check(
      "editor-export-enqueue.ts passes exportSubtitleVerticalPos to normalizeHeadlineHook",
      /normalizeHeadlineHook\(\s*rawHeadlineHook\s*,\s*Math\.max\(parsed\.preview\.audioDurationMs,\s*overlayDurationMs\)\s*,\s*exportSubtitleVerticalPos\s*,?\s*\)/.test(
        exportEnqueueSrc,
      ),
    );
  }

  console.log("\n[3] Web Editor Card Line Budget Parity");
  {
    const longText =
      "ระบบตัดคำภาษาไทยอัตโนมัติช่วยจัดบรรทัดซับไตเติลให้สวยงามและไม่ล้นเกินสองบรรทัดแม้ใช้ฟอนต์ขนาดใหญ่";
    const overBudgetCaps = [{ text: longText, startMs: 0, endMs: 4200, tag: "body" as const }];
    for (const fontSize of [80, 96]) {
      const budgeted = enforceCardLineBudget(overBudgetCaps, null, longText, "sentence", fontSize);
      check(
        `enforceCardLineBudget splits long Thai card into <=2-line cards at ${fontSize}px`,
        budgeted.length > 1 && budgeted.every((c) => fitsCardLineBudget(c.text, "sentence", fontSize)),
        `count=${budgeted.length}`,
      );
    }

    const editorPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/(dashboard)/video-editor/page.tsx"),
      "utf8",
    );
    check(
      "video-editor/page.tsx enforces card line budget on TTS timing path",
      /enforceCardLineBudget\(res\.captions,\s*res\.words,\s*res\.fullText,\s*"sentence",\s*subFontSize\)/.test(
        editorPageSrc,
      ),
    );
    check(
      "video-editor/page.tsx enforces card line budget on spoken-script fallback path",
      /enforceCardLineBudget\(fallback\.captions,\s*fallback\.words,\s*fallback\.fullText,\s*"sentence",\s*subFontSize\)/.test(
        editorPageSrc,
      ),
    );
  }

  console.log("\n[4] Audit Linter Precision & Null-Coercion Regression Guards");
  {
    // 4a. Audit CLI must not coerce SQL null positionY -> 0
    const auditCliSrc = fs.readFileSync(
      path.resolve(process.cwd(), "scripts/ops-daily-clip-quality-audit.ts"),
      "utf8",
    );
    check(
      "ops-daily-clip-quality-audit.ts uses toOptionalFiniteNumber for positionY/subtitleVerticalPos",
      auditCliSrc.includes("const posY = toOptionalFiniteNumber(r.positionY)")
        && auditCliSrc.includes("const subPos = toOptionalFiniteNumber(r.subtitleVerticalPos)"),
    );

    const noPosClip = lintClipSample({
      rawId: "clip_null_subpos",
      subtitleVerticalPos: null,
      renderConfig: {
        headlineHook: {
          enabled: true,
          headline: "พาดหัวตำแหน่งปกติ",
          durationMs: 3000,
          preset: "banner",
          topPercent: 18,
        },
        keywordPopups: [{ text: "ซับด้านล่าง", start: 0, end: 60, size: 80, color: "#FFF", isHighlight: false }],
      },
    });
    check(
      "headline topPercent=18% with null subtitleVerticalPos defaults to 82% and reports 0 safe-zone overlaps",
      noPosClip.defects.filter((d) => d.code === "headline_safe_zone_overlap").length === 0,
    );

    // 4b. Procedural motion:// scenes and non-overlapping clipOffset slices do NOT trigger broll_repeated_asset
    const distinctBroll = lintClipSample({
      rawId: "clip_motion_and_slices",
      renderConfig: {
        bgVideos: [
          {
            src: "motion://hyperframe.kinetic-stat",
            provider: "motion",
            start: 0,
            end: 3.5,
            motionTemplate: { templateId: "hyperframe.kinetic-stat", title: "Beat 1" },
          },
          {
            src: "motion://hyperframe.kinetic-stat",
            provider: "motion",
            start: 3.5,
            end: 7.0,
            motionTemplate: { templateId: "hyperframe.kinetic-stat", title: "Beat 2" },
          },
          {
            src: "/renders/footage-long.mp4",
            provider: "upload",
            start: 7.0,
            end: 10.0,
            clipOffset: 0,
            clipDuration: 15,
          },
          {
            src: "/renders/footage-long.mp4",
            provider: "upload",
            start: 10.0,
            end: 13.0,
            clipOffset: 4.0,
            clipDuration: 15,
          },
        ],
      },
    });
    check(
      "procedural motion:// scenes and non-overlapping clipOffset slices report 0 broll_repeated_asset",
      distinctBroll.defects.filter((d) => d.code === "broll_repeated_asset").length === 0,
      `defects=${JSON.stringify(distinctBroll.defects)}`,
    );

    // 4c. Overlapping/same-offset repeats MUST still trigger broll_repeated_asset
    const overlappingBroll = lintClipSample({
      rawId: "clip_overlapping_repeat",
      renderConfig: {
        bgVideos: [
          {
            src: "https://cdn.pexels.com/video/same-shot.mp4",
            provider: "pexels",
            start: 0,
            end: 3.5,
            clipOffset: 0,
          },
          {
            src: "https://cdn.pexels.com/video/same-shot.mp4",
            provider: "pexels",
            start: 3.5,
            end: 7.0,
            clipOffset: 0.5, // overlaps [0, 3.5]
          },
        ],
      },
    });
    assert.equal(
      overlappingBroll.defects.filter((d) => d.code === "broll_repeated_asset").length,
      1,
      "overlapping clipOffset repeat must still be detected",
    );
    check("overlapping clipOffset repeat still reports broll_repeated_asset", true);
  }

  console.log(`\nAll ${passed} HERO-160 verification checks passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
