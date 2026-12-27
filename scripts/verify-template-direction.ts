import assert from "node:assert/strict";
import { activeStylePacks, resolveStep1TemplateDefaults, resolveTemplatePostEdit } from "../src/lib/video-template-apply";
import { applyHeadlineHookPatchWithFallback, TITLE_DIRECTIONS, directTemplateTitle, normalizeHeadlineHook, resolvedTitleFont, titleEnterMs } from "../src/lib/headline-hook";
import { positionOpeningTitle, titleForPreview } from "../src/lib/title-placement";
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

// Stock and AI footage has no face boxes: a title from the script then follows its opening shot.
const footageFrom = (start: number) => ({ src: "https://example.com/b.mp4", start, end: start + 4 });
const footage = { src: "https://example.com/a.mp4", start: 0, end: 4 };
const cardAt = (start: number, end: number, themeId = "creator-violet") =>
  ({ src: "motion://quote-highlight", start, end, motionTemplate: { templateId: "quote-highlight", themeId } });
const plain = { ...base, artDirection: undefined, topPercent: 20, anchor: undefined, offsetPercent: undefined, durationMs: 3000, preset: "clean" as const };
const place = (hook: typeof plain | typeof base, bgVideos: object[], subtitleTop: number | null = 78) => titleForPreview(hook, { bgVideos }, subtitleTop);
assert.equal(place(plain, [footage]).topPercent, 17, "a plate sits above the face of a presenter");
assert.equal(place({ ...plain, preset: "viral" }, [footage]).topPercent, 50, "a pill sits below it, clear of the captions");
assert.equal(place({ ...plain, preset: "viral" }, [footage], null).topPercent, 60);
assert.equal(place({ ...plain, preset: "viral" }, [cardAt(0, 4)]).topPercent, 17, "a card leaves room at the top");
assert.equal(place(base, [footage]).topPercent, base.topPercent, "footage keeps the band of the direction");
assert.equal(place(base, [cardAt(0, 4)]).topPercent, 17);
assert.equal(place({ ...plain, durationMs: 3000 }, [cardAt(0, 4), footageFrom(4)]).leaveAtMs, 4000, "the title stays until its own card ends");
assert.equal(place(plain, [footage, cardAt(2.4, 5)]).leaveAtMs, 2400, "and leaves when a card brings its own message");
assert.equal(place(plain, [footage, cardAt(1, 5)]).leaveAtMs, undefined, "never before it can be read");
assert.equal(place(plain, [footage, footageFrom(2.6)]).leaveAtMs, 2600, "it does not hang over into the next picture");
assert.equal(place(plain, [footage, footageFrom(1.2), footageFrom(2.4)]).leaveAtMs, 2400);
assert.equal(place(plain, [cardAt(0, 1.2), cardAt(1.2, 4), footageFrom(4)]).leaveAtMs, undefined, "a later cut never keeps it longer");
assert.equal(place({ ...plain, durationMs: 5000 }, [cardAt(0, 4), footageFrom(4)]).leaveAtMs, undefined, "a chosen duration wins");
for (const hook of [plain, base]) {
  const once = place(hook, [cardAt(0, 4), footageFrom(4)]);
  assert.deepEqual(place(once, [cardAt(0, 4), footageFrom(4)]), once, "placing it again changes nothing");
  assert.equal(titleForPreview(hook, { bgVideos: [cardAt(0, 4)], faceSafePlacement: false }, 78), hook);
}
const lowPill = place({ ...plain, preset: "viral" }, [footage]);
assert.equal(place({ ...lowPill, preset: "clean" }, [footage]).topPercent, 17, "another look finds its own place");
assert.equal(place(lowPill, [cardAt(0, 4)]).topPercent, 17, "and so does another picture");
assert.equal(directTemplateTitle(lowPill, "thai-history").topPercent, TITLE_DIRECTIONS["thai-history"].top, "a style picked later puts it where it belongs");
assert.equal(directTemplateTitle({ ...lowPill, topPercent: 30, anchor: "top", offsetPercent: 30 }, "thai-history").topPercent, undefined, "unless the creator moved it");
assert.equal(place({ ...lowPill, topPercent: 30, anchor: "top", offsetPercent: 30 }, [footage]).topPercent, 30);
assert.equal(place({ ...lowPill, anchor: "top", offsetPercent: 50 }, [cardAt(0, 4)]).topPercent, 50, "or measured it from the other edge");
const stored = JSON.parse(JSON.stringify(lowPill));
assert.deepEqual(normalizeHeadlineHook(stored, totalDurationMs), stored, "saved and opened again");
const byHand = { ...plain, topPercent: 33 };
assert.equal(place(byHand, [cardAt(0, 4)]).topPercent, 33, "a title the creator moved stays");
const saved = { ...plain, leadText: undefined };
assert.equal(titleForPreview(saved, { bgVideos: [cardAt(0, 4)] }, 78), saved, "a title saved before keeps its place");
// A project saved where a direction used to put its title still counts as untouched.
for (const id of ["news-fast", "true-crime", "comic-story", "shop-review"] as const) {
  const { formerTop, top } = TITLE_DIRECTIONS[id];
  assert.equal(directTemplateTitle({ ...base, artDirection: id, topPercent: formerTop }, "thai-history").topPercent, TITLE_DIRECTIONS["thai-history"].top, id);
  assert.notEqual(formerTop, top);
}
assert.equal(directTemplateTitle(null, "news-fast", "banner").topPercent, 52, "on the line between the two pictures");
const numeric = { startMs: 5000, endMs: 8000, text: "เพิ่มขึ้น 35%" };
assert.equal(planStatCardsForCaptions([numeric], { enabled: true }).length, 1);
for (const text of ["เรื่องผีตอนกลางคืน", "ประวัติศาสตร์อยุธยา", "ละครชีวิต"]) {
  assert.deepEqual(planStatCardsForCaptions([{ startMs: 0, endMs: 3000, text }, numeric], { enabled: true }), []);
}
console.log(`PASS ${packs.length} template directions, editor parity, manual controls, face placement and stat cues`);
