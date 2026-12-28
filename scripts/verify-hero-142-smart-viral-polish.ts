/**
 * Regression & verification suite for HERO-142:
 *   "Enable Smart Viral Polish defaults (HeadlineHook, keyword highlights, subtle SFX, Stat Cards)
 *    and auto-mix Motion B-Roll beats"
 *
 * Run: npx tsx scripts/verify-hero-142-smart-viral-polish.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  DEFAULT_V2_SUB,
  buildV2BurnConfig,
  isSmartViralDefaultsEnabled,
  resolveSmartDefaultV2Sub,
  type V2Caption,
  type V2SubConfig,
} from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import type { SubtitleStylePresetConfig } from "../src/lib/editor-style-preset-contract";
import {
  HEADLINE_HOOK_PRESETS,
  MAX_SMART_DEFAULT_HEADLINE_CHARS,
  applyHeadlineHookPatchWithFallback,
  deriveSmartDefaultHeadlineHook,
  isHeadlineHookPreset,
  normalizeHeadlineHook,
  normalizeHeadlineHookDraft,
  resolveInitialPostPhaseHeadlineHook,
} from "../src/lib/headline-hook";
import { planStatCardsForCaptions } from "../src/lib/stat-cards";
import {
  activeStylePacks,
  stylePack,
  stylePackSubtitlePreset,
} from "../src/lib/style-pack-catalog";
import {
  planAutoMixMotionBeatIndices,
  planAutoMixSources,
  planSemanticAutoMixSources,
} from "../src/lib/automix-plan";

const THAI_COMBINING_OR_REPEAT_RE = /^[\u0E31\u0E33-\u0E3A\u0E47-\u0E4E\u0E46]/u;
const graphemeSegmenter = new Intl.Segmenter("th", { granularity: "grapheme" });

let passed = 0;
function check(label: string, cond: unknown, detail = ""): void {
  if (!cond) {
    console.error(`✗ ${label}${detail ? ` — ${detail}` : ""}`);
    process.exit(1);
  }
  console.log(`✓ ${label}`);
  passed += 1;
}

// ── 1. Smart Viral Polish Defaults in Editor v2 (subtitle-style.ts + usePostPhaseEditor.ts) ──
console.log("\n[1] Smart Viral Polish Defaults & Override Precedence");
{
  // Frozen DEFAULT_V2_SUB contract remains intact for legacy/MCP callers
  check(
    "DEFAULT_V2_SUB keeps frozen base shape for MCP & legacy draft equality",
    DEFAULT_V2_SUB.highlightKeywords === false
      && DEFAULT_V2_SUB.statCards === false
      && DEFAULT_V2_SUB.sfxMode === undefined
      && DEFAULT_V2_SUB.fontSize === 80
      && DEFAULT_V2_SUB.verticalPos === 82,
  );

  check(
    "isSmartViralDefaultsEnabled defaults ON and disables only when NEXT_PUBLIC_SMART_VIRAL_DEFAULTS === '0'",
    isSmartViralDefaultsEnabled(undefined) === true
      && isSmartViralDefaultsEnabled("1") === true
      && isSmartViralDefaultsEnabled("") === true
      && isSmartViralDefaultsEnabled("0") === false,
  );

  const freshCfg = resolveSmartDefaultV2Sub({});
  check(
    "fresh Post-Phase session enables highlightKeywords=true, statCards=true, sfxMode='subtle'",
    freshCfg.highlightKeywords === true
      && freshCfg.statCards === true
      && freshCfg.sfxMode === "subtle"
      && freshCfg.preset === DEFAULT_V2_SUB.preset
      && freshCfg.fontFamily === DEFAULT_V2_SUB.fontFamily,
    JSON.stringify(freshCfg),
  );

  // Rollback env flag NEXT_PUBLIC_SMART_VIRAL_DEFAULTS=0 restores bare defaults
  const prevEnv = process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS;
  try {
    process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS = "0";
    const envDisabledCfg = resolveSmartDefaultV2Sub({});
    check(
      "NEXT_PUBLIC_SMART_VIRAL_DEFAULTS='0' disables smart defaults cleanly",
      envDisabledCfg.highlightKeywords === false
        && envDisabledCfg.statCards === false
        && envDisabledCfg.sfxMode === undefined,
      JSON.stringify(envDisabledCfg),
    );
  } finally {
    if (prevEnv === undefined) delete process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS;
    else process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS = prevEnv;
  }

  // Explicit user saved editSnapshot / pendingDraft overrides ("none" / false) always win
  const userTurnedOffSaved: V2SubConfig = {
    ...freshCfg,
    highlightKeywords: false,
    statCards: false,
    sfxMode: "none",
  };
  const resumedUserOff = resolveSmartDefaultV2Sub({
    savedSubtitleConfig: userTurnedOffSaved,
  });
  check(
    "saved editSnapshot/pendingDraft with highlightKeywords=false, statCards=false, sfxMode='none' is never overwritten",
    resumedUserOff.highlightKeywords === false
      && resumedUserOff.statCards === false
      && resumedUserOff.sfxMode === "none",
    JSON.stringify(resumedUserOff),
  );

  // Explicit Brand Subtitle Style preset choices win
  const customBrandPreset: SubtitleStylePresetConfig = {
    preset: "shadow",
    effect: "fade",
    cardLen: "3",
    fontFamily: "Prompt",
    bold: false,
    fontWeight: 600,
    fontSize: 64,
    textColor: "#FFFFFF",
    accentColor: "#38BDF8",
    shadow: true,
    outline: false,
    outlineSize: 2,
    verticalPos: 78,
    highlightKeywords: false,
    statCards: false,
    sfxMode: "none",
  };
  const resolvedBrand = resolveSmartDefaultV2Sub({
    brandSubtitleConfig: customBrandPreset,
  });
  check(
    "explicit Brand Subtitle Style preset (false / 'none') wins over smart defaults",
    resolvedBrand.fontFamily === "Prompt"
      && resolvedBrand.fontSize === 64
      && resolvedBrand.highlightKeywords === false
      && resolvedBrand.statCards === false
      && resolvedBrand.sfxMode === "none",
    JSON.stringify(resolvedBrand),
  );

  // Legacy Brand Subtitle Style (typography only, no polish booleans) inherits smart defaults
  const typographyOnlyBrand: SubtitleStylePresetConfig = {
    preset: "box-rounded",
    effect: "pop",
    cardLen: "3",
    fontFamily: "Sarabun",
    bold: true,
    fontWeight: 900,
    fontSize: 68,
    textColor: "#FFFFFF",
    accentColor: "#FFE500",
    shadow: false,
    outline: false,
    outlineSize: 2,
    verticalPos: 76,
  };
  const resolvedTypographyBrand = resolveSmartDefaultV2Sub({
    brandSubtitleConfig: typographyOnlyBrand,
  });
  check(
    "typography-only Brand preset preserves brand font/size while inheriting smart viral polish",
    resolvedTypographyBrand.fontFamily === "Sarabun"
      && resolvedTypographyBrand.fontSize === 68
      && resolvedTypographyBrand.highlightKeywords === true
      && resolvedTypographyBrand.statCards === true
      && resolvedTypographyBrand.sfxMode === "subtle",
  );

  // Calm Style Packs (thai-history, health-simple, premium-product) keep sfxMode: "none"
  for (const calmId of ["thai-history", "health-simple", "life-drama", "premium-product"] as const) {
    const calmPack = stylePack(calmId);
    const viaPack = resolveSmartDefaultV2Sub({ activeStylePack: calmPack });
    const viaPreset = resolveSmartDefaultV2Sub({
      brandSubtitleConfig: stylePackSubtitlePreset(calmPack),
      activeStylePack: calmPack,
    });
    check(
      `calm Style Pack '${calmId}' keeps sfxMode='none' and is never overwritten to 'subtle'`,
      calmPack.sfxMode === "none"
        && viaPack.sfxMode === "none"
        && viaPreset.sfxMode === "none",
    );
  }

  const luxuryResolved = resolveSmartDefaultV2Sub({
    activeStylePack: stylePack("premium-product"),
  });
  check(
    "restrained 'premium-product' pack preserves highlightKeywords=false, statCards=false, sfxMode='none'",
    luxuryResolved.highlightKeywords === false
      && luxuryResolved.statCards === false
      && luxuryResolved.sfxMode === "none",
  );

  // StatCards smart behavior: renders [] on narrative captions, renders badge only on salient stats
  const narrativeCaptions: V2Caption[] = [
    { text: "เรื่องราวนี้เริ่มต้นขึ้นในหมู่บ้านเล็กๆ", startMs: 0, endMs: 2_800, tag: "hook" },
    { text: "ทุกคนต่างช่วยกันดูแลธรรมชาติอย่างตั้งใจ", startMs: 3_200, endMs: 6_500, tag: "body" },
  ];
  const statCaptions: V2Caption[] = [
    { text: "เปิดคลิปมาดูวิธีเพิ่มกำไรกันครับ", startMs: 0, endMs: 2_800, tag: "hook" },
    { text: "ยอดขายเติบโตขึ้น 320% ในเดือนเดียว", startMs: 3_500, endMs: 6_500, tag: "body" },
  ];
  check(
    "statCards=true is smart: produces [] when captions contain no salient stats, and 1 card when a stat exists",
    planStatCardsForCaptions(narrativeCaptions, { enabled: Boolean(freshCfg.statCards) }).length === 0
      && planStatCardsForCaptions(statCaptions, { enabled: Boolean(freshCfg.statCards), headlineHookEndMs: 3_000 }).length === 1,
  );

  // Burn config carries smart polish flags cleanly
  const smartBurn = buildV2BurnConfig(
    "/renders/base.mp4",
    statCaptions,
    12_000,
    freshCfg,
  );
  check(
    "buildV2BurnConfig emits subtitleHighlightKeywords=true, subtitleStatCards=true, sfxMode='subtle' for fresh smart cfg",
    smartBurn.subtitleHighlightKeywords === true
      && smartBurn.subtitleStatCards === true
      && smartBurn.sfxMode === "subtle",
  );
}

// ── 2. Auto-Seeded 3s HeadlineHook Opener & Thai Grapheme Safety (headline-hook.ts) ──
console.log("\n[2] Auto-Seeded 3s HeadlineHook Opener & User Opt-Out Persistence");
{
  const longThaiHookCaptions = [
    {
      text: "  ทำไมอัลกอริทึมแพลตฟอร์มไม่ดันคลิปสั้นที่ตั้งใจตัดต่อหนักมากทุกวัน?!  ",
      startMs: 0,
      endMs: 4_200,
      tag: "hook",
    },
    {
      text: "คำตอบอยู่ที่สามวินาทีแรกของการเปิดประเด็นครับ",
      startMs: 4_200,
      endMs: 12_000,
      tag: "body",
    },
  ];

  const smartHook = deriveSmartDefaultHeadlineHook({
    captions: longThaiHookCaptions,
    totalDurationMs: 12_000,
    accentColor: "#FFE500",
  });
  assert.ok(smartHook, "expected smart HeadlineHookConfig for 12s clip");
  const codePointLen = Array.from(smartHook.headline).length;
  const graphemeLen = Array.from(graphemeSegmenter.segment(smartHook.headline)).length;
  check(
    "deriveSmartDefaultHeadlineHook produces enabled=true, durationMs=3000 (3s), valid preset, and <= 36 code points/graphemes",
    smartHook.enabled === true
      && smartHook.durationMs === 3_000
      && isHeadlineHookPreset(smartHook.preset)
      && (HEADLINE_HOOK_PRESETS as readonly string[]).includes(smartHook.preset)
      && codePointLen > 0
      && codePointLen <= MAX_SMART_DEFAULT_HEADLINE_CHARS
      && graphemeLen <= MAX_SMART_DEFAULT_HEADLINE_CHARS,
    JSON.stringify(smartHook),
  );
  check(
    "deriveSmartDefaultHeadlineHook trims cleanly on Thai word/loanword boundaries without splitting 'อัลกอริทึม' or 'แพลตฟอร์ม'",
    smartHook.headline.includes("อัลกอริทึม")
      && smartHook.headline.includes("แพลตฟอร์ม")
      && !smartHook.headline.endsWith("แพลต")
      && !smartHook.headline.endsWith("อัลกอ"),
    smartHook.headline,
  );

  // Thai combining-mark stress test: dense tone marks + above/below vowels around char 36
  const denseCombiningCaptions = [
    {
      text: "เรื่องนี้ที่พี่น้องผู้ซื้อเสื้อผ้าชั้นดีต้องรู้ไว้ตั้งแต่เนิ่นๆก่อนเสียเงินฟรี",
      startMs: 0,
      endMs: 5_000,
      tag: "hook",
    },
  ];
  const denseHook = deriveSmartDefaultHeadlineHook({
    captions: denseCombiningCaptions,
    totalDurationMs: 15_000,
  });
  assert.ok(denseHook, "expected smart hook for dense Thai combining-mark text");
  const remainderAfterHeadline = denseCombiningCaptions[0].text.slice(denseHook.headline.length);
  check(
    "dense Thai combining-mark text never cuts mid-Thai combining mark and stays <= 36 code points",
    Array.from(denseHook.headline).length <= 36
      && !THAI_COMBINING_OR_REPEAT_RE.test(remainderAfterHeadline)
      && denseCombiningCaptions[0].text.startsWith(denseHook.headline),
    `headline="${denseHook.headline}" next="${Array.from(remainderAfterHeadline).slice(0, 3).join("")}"`,
  );

  // HERO-178: a grapheme boundary inside one long token is not a word boundary.
  const monsterHook = deriveSmartDefaultHeadlineHook({
    captions: [{ text: "กิ้".repeat(30), startMs: 0, endMs: 3_000, tag: "hook" }],
    totalDurationMs: 10_000,
  });
  check("an unbreakable token beyond the budget leaves the automatic hook unset", !monsterHook);

  // Exact 8.0s boundary clip clamps duration safely to <= 35% of clip duration (2800ms <= 2800ms)
  const eightSecHook = deriveSmartDefaultHeadlineHook({
    captions: [{ text: "สรุปเทคนิคขายดีในคลิปสั้น", startMs: 0, endMs: 2_500, tag: "hook" }],
    totalDurationMs: 8_000,
  });
  assert.ok(eightSecHook, "expected smart hook for 8.0s clip");
  check(
    "8.0s clip clamps smart hook durationMs to <= 35% of clip duration (2800ms) and stays canonical under normalizeHeadlineHook",
    eightSecHook.durationMs <= Math.floor(8_000 * 0.35)
      && normalizeHeadlineHook(eightSecHook, 8_000)?.durationMs === eightSecHook.durationMs,
    JSON.stringify(eightSecHook),
  );

  // Ultra-short < 8s clips, empty captions, and NEXT_PUBLIC_SMART_VIRAL_DEFAULTS=0 return undefined
  check(
    "returns undefined for ultra-short < 8s clips (7999ms and 5000ms)",
    deriveSmartDefaultHeadlineHook({
      captions: longThaiHookCaptions,
      totalDurationMs: 7_999,
    }) === undefined
      && deriveSmartDefaultHeadlineHook({
        captions: longThaiHookCaptions,
        totalDurationMs: 5_000,
      }) === undefined,
  );
  check(
    "returns undefined when captions array is empty",
    deriveSmartDefaultHeadlineHook({
      captions: [],
      totalDurationMs: 20_000,
    }) === undefined,
  );
  check(
    "returns undefined when enabledByEnv === false or NEXT_PUBLIC_SMART_VIRAL_DEFAULTS === '0'",
    deriveSmartDefaultHeadlineHook({
      captions: longThaiHookCaptions,
      totalDurationMs: 20_000,
      enabledByEnv: false,
    }) === undefined,
  );

  const prevEnv = process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS;
  try {
    process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS = "0";
    check(
      "process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS='0' disables deriveSmartDefaultHeadlineHook",
      deriveSmartDefaultHeadlineHook({
        captions: longThaiHookCaptions,
        totalDurationMs: 20_000,
      }) === undefined,
    );
  } finally {
    if (prevEnv === undefined) delete process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS;
    else process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS = prevEnv;
  }

  // Post-Phase wiring: fresh session auto-seeds -> user toggles OFF (enabled: false) -> reload NEVER turns back on
  const openingCaptions = [{ ...longThaiHookCaptions[0], text: "ทำไมแพลตฟอร์มไม่ดันคลิปสั้นของเรา?!" }, ...longThaiHookCaptions.slice(1)];
  check(
    "an opening question that is too long and has no safe place to stop gives no automatic title",
    resolveInitialPostPhaseHeadlineHook({
      captions: longThaiHookCaptions,
      headlineSourceText: longThaiHookCaptions.map((c) => c.text).join(" "),
      totalDurationMs: 15_000,
    }).enabled === false,
  );
  const initialFreshResolved = resolveInitialPostPhaseHeadlineHook({
    captions: openingCaptions,
    headlineSourceText: openingCaptions.map((c) => c.text).join(" "),
    totalDurationMs: 15_000,
  });
  check(
    "fresh Post-Phase preview with no initialHeadlineHook or editSnapshot auto-enables 3s smart hook",
    initialFreshResolved.enabled === true && initialFreshResolved.durationMs === 3_000,
  );

  // Simulate user clicking the HeadlineHook toggle OFF in HeadlineHookControls (`setHeadlineHook({ enabled: false })`)
  const toggledOffDraft = normalizeHeadlineHookDraft(
    applyHeadlineHookPatchWithFallback(
      initialFreshResolved,
      { enabled: false },
      openingCaptions.map((c) => c.text).join(" "),
      15_000,
    ),
    15_000,
  )!;
  const persistedInProjectDraft = normalizeHeadlineHook(toggledOffDraft, 15_000)!;
  const afterReloadResolved = resolveInitialPostPhaseHeadlineHook({
    initialHeadlineHook: persistedInProjectDraft,
    captions: openingCaptions,
    headlineSourceText: openingCaptions.map((c) => c.text).join(" "),
    totalDurationMs: 15_000,
  });
  check(
    "explicit user opt-out (enabled: false) survives project save/reload and NEVER re-enables",
    afterReloadResolved.enabled === false
      && afterReloadResolved.headline === initialFreshResolved.headline,
    JSON.stringify(afterReloadResolved),
  );

  // Saved editSnapshot without a headlineHook decision never retroactively turns HeadlineHook ON
  const legacyExportSnapshotResolved = resolveInitialPostPhaseHeadlineHook({
    hasSavedSnapshot: true,
    captions: openingCaptions,
    headlineSourceText: openingCaptions.map((c) => c.text).join(" "),
    totalDurationMs: 15_000,
  });
  check(
    "resuming a saved editSnapshot without a headlineHook decision keeps enabled=false",
    legacyExportSnapshotResolved.enabled === false,
  );

  // Step 1 explicit headlineHook always wins over smart default
  const step1Hook = normalizeHeadlineHook(
    {
      enabled: true,
      headline: "พาดหัวที่ตั้งเองจาก Step 1",
      durationMs: 5_000,
      preset: "news",
      topPercent: 22,
    },
    15_000,
  )!;
  const step1Resolved = resolveInitialPostPhaseHeadlineHook({
    initialHeadlineHook: step1Hook,
    captions: openingCaptions,
    headlineSourceText: openingCaptions.map((c) => c.text).join(" "),
    totalDurationMs: 15_000,
  });
  check(
    "explicit Step 1 headlineHook wins verbatim over smart default",
    step1Resolved.enabled === true
      && step1Resolved.headline === "พาดหัวที่ตั้งเองจาก Step 1"
      && step1Resolved.durationMs === 5_000
      && step1Resolved.preset === "news",
  );
}

// ── 3. Upgraded Active Style Packs & AutoMix Salient Beat Motion B-Roll ──
console.log("\n[3] Active Style Packs & AutoMix Motion B-Roll Beat Planner");
{
  const expectedUpgradedPacks = [
    "thai-history",
    "life-drama",
    "finance-clear",
    "news-fast",
    "health-simple",
    "comic-story",
    "shop-review",
    "listicle-fast",
    "ai-tech-doc",
    "true-crime",
    "self-growth",
    "event-mission-vlog",
    "proud-moment-highlight",
    "product-beat-showcase",
  ] as const;
  for (const id of expectedUpgradedPacks) {
    const pack = stylePack(id);
    const narrative = id === "thai-history" || id === "life-drama" || id === "true-crime";
    check(
      "Style Pack " + id + " highlights keywords and reserves stat cards for non-narrative packs",
      pack.highlightKeywords === true && pack.statCards === !narrative,
    );
  }
  check(
    "activeStylePacks() count remains 16 with calm/luxury packs preserving their sfxMode",
    activeStylePacks().length === 16
      && stylePack("thai-history").sfxMode === "none"
      && stylePack("health-simple").sfxMode === "none"
      && stylePack("premium-product").sfxMode === "none",
  );

  // Salient numeric / percentage / currency / multiplier / checklist beats
  const mixedScriptCaptions = [
    { text: "สวัสดีครับวันนี้มาดูวิธีปรับหน้าเพจให้ขายดีขึ้นกัน" },
    { text: "ยอดขายของร้านเพิ่มขึ้น 320% หลังจากแก้โครงสร้างคลิป" },
    { text: "ลูกค้าเดินเข้ามาเลือกดูสินค้าในร้านอย่างต่อเนื่อง" },
    { text: "สรุป 3 ขั้นตอนช่วยประหยัดงบโฆษณาได้ถึง 15,000 บาท" },
    { text: "กดติดตามไว้เพื่อรับเทคนิคดีๆ ในคลิปถัดไปครับ" },
  ];
  const pickedMixed = planAutoMixMotionBeatIndices(mixedScriptCaptions);
  check(
    "planAutoMixMotionBeatIndices picks the 2 salient percentage & checklist/currency windows [1, 3]",
    JSON.stringify(pickedMixed) === JSON.stringify([1, 3]),
    `got ${JSON.stringify(pickedMixed)}`,
  );

  // Respects maxMotionBeats option and avoids adjacent motion windows
  const denseStatsCaptions = [
    { text: "เปิดด้วยตัวเลขเติบโต 150%" },
    { text: "ต่อเนื่องด้วยกำไร 4.5x ทันที" },
    { text: "ลดรายจ่ายได้ 25,000 บาทต่อเดือน" },
    { text: "ทำตาม 5 วิธีนี้เห็นผลจริง" },
  ];
  const pickedCapped1 = planAutoMixMotionBeatIndices(denseStatsCaptions, { maxMotionBeats: 1 });
  const pickedDefault2 = planAutoMixMotionBeatIndices(denseStatsCaptions);
  check(
    "planAutoMixMotionBeatIndices respects maxMotionBeats=1 and spaces default 2 beats non-adjacently",
    pickedCapped1.length === 1
      && pickedDefault2.length === 2
      && Math.abs(pickedDefault2[1]! - pickedDefault2[0]!) > 1,
    `capped1=${JSON.stringify(pickedCapped1)} default2=${JSON.stringify(pickedDefault2)}`,
  );

  // English & comparison beats (x, $, %, checklist, vs)
  const englishAndContrastCaptions = [
    { text: "Let us walk through the studio setup this morning" },
    { text: "Conversion rate jumped 3.5x with a simple 4 checklist flow" },
    { text: "Sitting by the window drinking coffee quietly" },
    { text: "เปรียบเทียบวิธีตัดมือแบบเดิม vs ระบบอัตโนมัติยุคใหม่" },
  ];
  const pickedEnglishContrast = planAutoMixMotionBeatIndices(englishAndContrastCaptions);
  check(
    "planAutoMixMotionBeatIndices detects English multiplier/checklist and Thai/English vs comparison beats [1, 3]",
    JSON.stringify(pickedEnglishContrast) === JSON.stringify([1, 3]),
    `got ${JSON.stringify(pickedEnglishContrast)}`,
  );

  // Plain narrative sentences NEVER false-trigger (even with everyday time/person mentions or words containing 'x')
  const plainNarrativeCaptions = [
    { text: "เช้าวันหนึ่งท่ามกลางสายฝนโปรยปรายในเมืองเล็กๆ" },
    { text: "เธอตื่นนอนตอน 7 โมงเช้าแล้วเดินไปร้านกาแฟกับเพื่อน 2 คน" },
    { text: "Just relax by the wooden box and enjoy the warm sunlight" },
    { text: "เรื่องราวความทรงจำดีๆ ที่ไม่มีวันลืมเลือน" },
    { text: "ขอบคุณทุกคนที่รับชมจนจบคลิปนะครับ" },
  ];
  const pickedNarrative = planAutoMixMotionBeatIndices(plainNarrativeCaptions);
  check(
    "planAutoMixMotionBeatIndices returns [] on plain narrative sentences without over-triggering",
    pickedNarrative.length === 0,
    `got ${JSON.stringify(pickedNarrative)}`,
  );

  // Backward compatibility of planAutoMixSources & planSemanticAutoMixSources + opt-in allowMotionBeats
  const weights = { video: 3, photo: 2, ai: 1 };
  const base6 = planAutoMixSources(6, weights);
  const defaultSemantic = planSemanticAutoMixSources(
    6,
    weights,
    [
      "สวัสดีทุกคนครับ",
      "ยอดขายโตขึ้น 250% ในไตรมาสนี้",
      "กำลังเดินและพิมพ์งานบนโน้ตบุ๊กในออฟฟิศ",
      "เปรียบเหมือนกับดักจิตวิทยาในตลาดนัดกรุงเทพ",
      "สรุป 3 ขั้นตอนลดต้นทุน 20,000 บาท",
      "กำลังชงกาแฟและเทลงแก้วใส",
    ],
  );
  check(
    "default planSemanticAutoMixSources keeps 100% backward-compatible AutoMixSource[] without 'motion'",
    defaultSemantic.length === 6
      && defaultSemantic.every((s) => s === "video" || s === "photo" || s === "ai")
      && defaultSemantic.filter((s) => s === "ai").length === base6.filter((s) => s === "ai").length,
    defaultSemantic.join(","),
  );

  const motionSemantic = planSemanticAutoMixSources(
    6,
    weights,
    [
      "สวัสดีทุกคนครับ",
      "ยอดขายโตขึ้น 250% ในไตรมาสนี้",
      "กำลังเดินและพิมพ์งานบนโน้ตบุ๊กในออฟฟิศ",
      "เปรียบเหมือนกับดักจิตวิทยาในตลาดนัดกรุงเทพ",
      "สรุป 3 ขั้นตอนลดต้นทุน 20,000 บาท",
      "กำลังชงกาแฟและเทลงแก้วใส",
    ],
    { allowMotionBeats: true },
  );
  check(
    "opt-in planSemanticAutoMixSources({ allowMotionBeats: true }) upgrades salient free slots to 'motion' while preserving paid 'ai' slot",
    motionSemantic.includes("motion")
      && motionSemantic[1] === "motion"
      && motionSemantic.filter((s) => s === "motion").length <= 2
      && motionSemantic.indexOf("ai") === defaultSemantic.indexOf("ai"),
    motionSemantic.join(","),
  );

  // Source wiring contract in usePostPhaseEditor.ts
  const postEditorSrc = readFileSync(
    path.join(process.cwd(), "src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts"),
    "utf8",
  );
  check(
    "usePostPhaseEditor wires both resolveSmartDefaultV2Sub and resolveInitialPostPhaseHeadlineHook",
    postEditorSrc.includes("resolveSmartDefaultV2Sub(")
      && postEditorSrc.includes("resolveInitialPostPhaseHeadlineHook("),
  );
}

console.log(`\n✅ ALL ${passed} HERO-142 SMART VIRAL POLISH CHECKS PASSED`);
