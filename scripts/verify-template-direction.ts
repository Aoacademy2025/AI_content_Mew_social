import assert from "node:assert/strict";
import { activeStylePacks, resolveStep1TemplateDefaults, resolveTemplatePostEdit } from "../src/lib/video-template-apply";
import { applyHeadlineHookPatchWithFallback, TITLE_DIRECTIONS, directTemplateTitle, normalizeHeadlineHook, resolvedTitleFont, titleEnterMs } from "../src/lib/headline-hook";
import { positionOpeningTitle } from "../src/lib/title-placement";
import { planStatCardsForCaptions } from "../src/lib/stat-cards";
import { FONTS_LIST, subtitleFontOption } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";

const headlineSourceText = "ทำไมถึงต่างกัน?";
const totalDurationMs = 15000;
const packs = activeStylePacks();
assert.deepEqual(Object.keys(TITLE_DIRECTIONS).sort(), packs.map(p => p.id).sort());
for (const { id } of packs) {
  const first = resolveStep1TemplateDefaults(id, { scriptText: headlineSourceText, estimatedDurationMs: totalDurationMs });
  const post = resolveTemplatePostEdit({ templateId: id, headlineSourceText, totalDurationMs });
  const hook = post.headlineHook;
  assert.ok(hook);
  assert.deepEqual(first.headlineHook, hook, id);
  assert.equal(hook.artDirection, id);
  assert.equal(applyHeadlineHookPatchWithFallback(hook, { preset: hook.preset }, headlineSourceText, totalDurationMs).artDirection, undefined);
  assert.equal(applyHeadlineHookPatchWithFallback(hook, { headline: 'ใหม่' }, headlineSourceText, totalDurationMs).artDirection, id);
  assert.equal(hook.topPercent, TITLE_DIRECTIONS[id].top);
  assert.equal(resolvedTitleFont(hook), TITLE_DIRECTIONS[id].font);
  assert.ok(titleEnterMs(hook) < hook.durationMs / 3);
  assert.equal(resolvedTitleFont({ ...hook, fontFamily: "Kanit" }), "Kanit");
  assert.deepEqual(normalizeHeadlineHook(JSON.parse(JSON.stringify(hook)), totalDurationMs), hook);
  assert.ok(FONTS_LIST.some(f => f.value === subtitleFontOption(post.subtitleConfig.fontFamily)), id);
}

const base = resolveTemplatePostEdit({ templateId: "thai-history", totalDurationMs, headlineSourceText }).headlineHook!;
for (const invalid of ["__proto__", "toString", "not-in-the-catalog", {}]) {
  assert.equal(normalizeHeadlineHook({ ...base, artDirection: invalid })?.artDirection, undefined);
}
const shot = { startMs: 1200, endMs: 4000, faceBoxes: [{ x: 0.35, y: 0.11, width: 0.28, height: 0.18 }] };
const shifted = positionOpeningTitle(base, [shot], 78);
assert.ok(shifted.topPercent >= 42 && 78 - shifted.topPercent >= 28);
assert.deepEqual(positionOpeningTitle(base, [{ start: 1.2, end: 4, faceBoxes: shot.faceBoxes }], 78), shifted);
assert.equal(positionOpeningTitle(base, [{ ...shot, brollEnabled: false }]), base);
assert.equal(positionOpeningTitle(base, [{ ...shot, startMs: 5000, endMs: 7000 }]), base);
const manual = { ...base, topPercent: 28 };
assert.equal(positionOpeningTitle(manual, [shot]), manual);
assert.equal(directTemplateTitle(manual, "news-fast").topPercent, undefined);
assert.equal(directTemplateTitle(base, "news-fast").topPercent, TITLE_DIRECTIONS["news-fast"].top);
const numeric = { startMs: 5000, endMs: 8000, text: "เพิ่มขึ้น 35%" };
assert.equal(planStatCardsForCaptions([numeric], { enabled: true }).length, 1);
for (const text of ["เรื่องผีตอนกลางคืน", "ประวัติศาสตร์อยุธยา", "ละครชีวิต"]) {
  assert.deepEqual(planStatCardsForCaptions([{ startMs: 0, endMs: 3000, text }, numeric], { enabled: true }), []);
}
console.log(`PASS ${packs.length} template directions, editor parity, manual controls, face placement and stat cues`);
