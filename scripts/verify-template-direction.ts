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
assert.equal(place(plain, [footage]).topPercent, 14, "a plate sits above the face of a presenter");
assert.equal(place({ ...plain, preset: "viral" }, [footage]).topPercent, 50, "a pill sits below it, clear of the captions");
assert.equal(place({ ...plain, preset: "viral" }, [footage], null).topPercent, 64);
assert.equal(place({ ...plain, preset: "viral" }, [cardAt(0, 4)]).topPercent, 17, "a card leaves room at the top");
assert.ok(place({ ...plain, preset: "viral" }, [{ src: "motion://paper.quote-stamp", start: 0, end: 4, motionTemplate: { templateId: "paper.quote-stamp" } }]).topPercent >= 45, "over one that did not, the title goes below its words");
assert.equal(place(base, [footage]).topPercent, base.topPercent - 3, "footage keeps the band of the direction, one line hangs as high as two");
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
assert.equal(place({ ...lowPill, preset: "clean" }, [footage]).topPercent, 14, "another look finds its own place");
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
for (const id of ["news-fast", "true-crime", "comic-story", "shop-review", "thai-history"] as const) {
  const { formerTop, top } = TITLE_DIRECTIONS[id];
  assert.equal(directTemplateTitle({ ...base, artDirection: id, topPercent: formerTop }, "finance-clear").topPercent, TITLE_DIRECTIONS["finance-clear"].top, id);
  assert.notEqual(formerTop, top);
}
assert.equal(directTemplateTitle(null, "news-fast", "banner").topPercent, 52, "on the line between the two pictures");

// A title from the script is gone with the last of its own words.
{
  const lines = (...parts: [string, number][]) => {
    let at = 0;
    return parts.map(([text, endMs]) => ({ text, startMs: at, endMs: (at = endMs) }));
  };
  const titled = (headline: string, leadText: string, captions: ReturnType<typeof lines>, bgVideos: object[] = [footage, footageFrom(4)], more = {}) =>
    titleForPreview({ ...plain, headline, leadText, ...more }, { bgVideos }, 78, captions);
  for (const [headline, lead, captions, end, why] of [
    ["ก่อนนอนคืนนี้ ปิดปลั๊กให้ครบ", "ก่อนนอนคืนนี้", lines(["ก่อนนอนคืนนี้", 2270], ["ปิดปลั๊กให้ครบ", 4500], ["ไฟจะได้ไม่รั่ว", 6800]), 4500, "across a cut, to the end of its second line"],
    ["ร้านเงียบไปไหม", "", lines(["ร้านเงียบไปไหม", 1930], ["ลองเปลี่ยนมุมถ่าย", 3900]), 2000, "two seconds at least, also when it is said sooner"],
    ["หยุด! อย่าเพิ่งโอนเงิน", "หยุด!", lines(["หยุด อย่าเพิ่งโอนเงิน", 1100], ["ถ้าเจอข้อความแบบนี้", 3300]), 2000, "never too short to read"],
    ["iPhone 17 Pro แบตอึดขึ้นจริงไหม", "iPhone 17 Pro", lines(["iPhone", 700], ["17 Pro", 1400], ["แบตอึดขึ้นจริงไหม", 3400], ["ผมลองใช้มา 7 วัน", 5200]), 3400, "one word on each card"],
    ["ออมวันละ 20 บาท", "ออมวันละ", lines(["ออมวันละ 20", 1900], ["บาทครบ 1 ปี", 3800]), 2000, "the caption that finishes it goes on alone"],
    ["วันนี้มาทำไข่เจียวให้ฟูกรอบ", "วันนี้มาทำ", lines(["วันนี้มาทำไข่เจียวให้ฟูกรอบแบบร้านอาหารตามสั่ง", 6000]), 3522, "or, all in one card, once it is said"],
    ["วันนี้พาไปดูตลาดเช้าเชียงใหม่", "วันนี้พาไป", lines(["สวัสดีครับ", 1200], ["วันนี้พาไปดูตลาดเช้าเชียงใหม่", 5200], ["ของกินเพียบ", 6900]), 5200, "after a greeting"],
    ["ทำไมร้านนี้ขายดี ทั้งที่แพงกว่า", "ทำไมร้านนี้ขายดี", lines(["ทำไมร้านนี้ขายดี", 4600], ["ทั้งที่แพงกว่า", 7600]), 4600, "a slow voice: it leaves between two lines"],
  ] as const) {
    const placed = titled(headline, lead, captions as ReturnType<typeof lines>);
    assert.ok(Math.abs(placed.leaveAtMs! - end) <= 40, `${headline}: ${why} (${placed.leaveAtMs})`);
    assert.deepEqual(titleForPreview(placed, { bgVideos: [footage, footageFrom(4)] }, 78, captions as ReturnType<typeof lines>), placed, "placing it again changes nothing");
    assert.equal(normalizeHeadlineHook(JSON.parse(JSON.stringify(placed)), 15_000)!.leaveAtMs, placed.leaveAtMs, "saved and opened again");
  }
  const two = lines(["ขายของในไบโอ", 1900], ["เริ่มจากลิงก์เดียว", 3830], ["เลือกรูปสินค้า", 5700]);
  const shop = ["ขายของในไบโอ เริ่มจากลิงก์เดียว", "ขายของในไบโอ", two] as const;
  assert.equal(titled(...shop, [cardAt(0, 2.8), cardAt(2.8, 6)]).leaveAtMs, 2800, "a card brings its own message");
  assert.equal(titled(...shop, [footage, cardAt(2, 6)]).leaveAtMs, 1900, "a long rest is left to its caption");
  assert.equal(titled(...shop, [cardAt(0, 9)]).leaveAtMs, 3830, "over one long card it still goes with the voice");
  assert.equal(titled(...shop, [footage, footageFrom(3.6)]).leaveAtMs, 3600, "a cut on its last word takes it along");
  assert.equal(titled(...shop, undefined, { durationMs: 5000 }).leaveAtMs, undefined, "a chosen duration wins");
  assert.equal(titled(...shop, undefined, { timeChosen: true }).leaveAtMs, undefined, "also when it is the standard one");
  assert.equal(titled("คำที่พิมพ์เอง", "", two).leaveAtMs, undefined, "words nobody says keep the standard beat");
  assert.deepEqual(titleForPreview(saved, { bgVideos: [footage] }, 78, two), saved, "and so does a title saved before");
  // It must be the whole title that is said. One that only starts like the script is someone's own line.
  for (const [headline, ...parts] of [
    ["ร้านนี้เปิดถึงกี่โมง ใครอยู่แถวนี้ต้องแวะ", "ร้านนี้เปิดถึง", "สี่ทุ่มทุกวัน", "มีที่จอดรถ"],
    ["ครีมกันแดดตัวนี้หน้าไม่วอกจริงเหรอ", "ครีมกันแดดตัวนี้", "ราคา 390 บาท", "ทาแล้วหน้าไม่วอก"],
    ["iPhone 16 คุ้มไหม สำหรับคนใช้รุ่นเก่า", "iPhone 16", "คุ้มไหม", "ในราคานี้"],
    ["5 เมนูไข่ ที่เด็กยอมกินผัก", "5 เมนูไข่", "เมนูแรก ไข่ตุ๋น", "เมนูที่สอง ไข่ม้วน"],
  ]) {
    const said = lines(...parts.map((text, i): [string, number] => [text, 1500 * (i + 1)]));
    assert.equal(titled(headline, "", said, [footage]).leaveAtMs, undefined, `${headline}: keeps the standard beat`);
    assert.equal(titled(headline, "", said, [footage, footageFrom(2.4)], { typed: true }).leaveAtMs, undefined, `${headline}: typed`);
  }
  assert.equal(titled(...shop, [footage], { typed: true }).leaveAtMs, undefined, "typed words keep their time even when the voice says them");
  const face = (y: number, height: number) => ({ faceBoxes: [{ x: 0.2, y, width: 0.5, height }] });
  const busy = [{ ...footage, end: 3 }, { ...footageFrom(3), ...face(0, 1) }];
  assert.equal(titled(...shop, busy).leaveAtMs, 3000, "no clear place in the next shot: it stays with its own");
  const low = titled(...shop, undefined, { preset: "viral" });
  assert.equal(low.topPercent, 67, "no caption under it: a pill takes its room, below the chin and the neck");
  const lowSaved = JSON.parse(JSON.stringify(low));
  assert.deepEqual(normalizeHeadlineHook(lowSaved, 15_000, 78), lowSaved, "and the export keeps it there");
  // The longer time a style gives a low title is nobody's choice: the title leaves with the shot it was placed for.
  const slow = { preset: "viral", durationMs: 3500 };
  const gone = titled(...shop, [{ ...footage, end: 3.8 }, footageFrom(3.8)], slow);
  assert.equal(gone.leaveAtMs, undefined, "all its time is over before the cut");
  const question = lines(["ขายของในไบโอ", 1200], ["เริ่มจากลิงก์เดียว", 2600], ["เลือกรูปสินค้า", 5700]);
  const cutAt = (at: number, more = {}) => titled(shop[0], shop[1], question, [{ ...footage, end: at }, footageFrom(at)], { ...slow, ...more });
  assert.equal(cutAt(2.9).leaveAtMs, 2900, "not over the face in the next shot");
  assert.equal(cutAt(2.9).topPercent, 67, "and off the hands, with no caption under it");
  assert.equal(cutAt(2.2).leaveAtMs, undefined, "its words are not cut off");
  assert.equal(cutAt(3.3).leaveAtMs, 2600, "the caption that comes long before the cut gets its room");
  assert.equal(normalizeHeadlineHook(JSON.parse(JSON.stringify(cutAt(2.9))), 15_000, 78)!.leaveAtMs, 2900, "saved and opened again");
  assert.equal(cutAt(2.9, { timeChosen: true }).leaveAtMs, undefined, "a chosen duration wins");
  assert.equal(cutAt(2.9, { typed: true }).leaveAtMs, undefined, "and so do typed words");
  assert.equal(cutAt(2.9, { preset: "clean" }).leaveAtMs, undefined);
  const spoken = (...words: Array<readonly [startMs: number, endMs: number]>) => words.map(([startMs, endMs]) => ({ startMs, endMs }));
  // The caption stays on through the pause after its last word. A cut in that pause takes the title with it.
  for (const [headline, lead, captions, cut, words, end, why] of [
    ["แกะกล่อง หูฟังไร้สาย", "แกะกล่อง", lines(["แกะกล่อง หูฟังไร้สาย", 2700], ["เสียงดีเกินราคา", 4600]), 1.9, spoken([0, 600], [600, 1500], [2750, 4400]), 1900, "gone at the cut"],
    ["ปลูกผักสวนครัวในคอนโด", "ปลูกผัก", lines(["ปลูกผักสวนครัวในคอนโด", 3000], ["แค่มีระเบียงก็พอ", 5000]), 2, spoken([0, 900], [900, 2800], [3050, 4800]), 3000, "still being said: it stays"],
    ["เช็กก่อนซื้อรถมือสอง", "เช็กก่อนซื้อ", lines(["เช็กก่อนซื้อรถมือสอง", 2600], ["เริ่มจากใต้ท้องรถ", 4500]), 1.4, spoken([0, 1300], [2650, 4300]), 2600, "too soon to read it"],
    ["เที่ยวน่าน 3 วัน 2 คืน", "เที่ยวน่าน", lines(["เที่ยวน่าน 3 วัน 2 คืน", 4200], ["งบไม่ถึงสามพัน", 6000]), 2.4, spoken([0, 2300], [4250, 5800]), 4200, "a long pause: the line would come back"],
    ["ผิวแห้งหน้าหนาว ทำยังไงดี", "ผิวแห้งหน้าหนาว", lines(["ผิวแห้งหน้าหนาว", 1500], ["ทำยังไงดี", 3300], ["ลองสามข้อนี้", 5000]), 2.6, spoken([0, 1300], [1550, 2700], [3350, 4800]), 2600, "the ring of the last word can cross the cut"],
    ["ทำไมกาแฟร้านนี้ถึงขม", "ทำไมกาแฟ", lines(["ทำไมกาแฟร้านนี้ถึงขม", 2400], ["คำตอบอยู่ที่น้ำ", 4300]), 1.8, undefined, 2400, "without word times it keeps to the caption"],
  ] as const) {
    const shots = [{ ...footage, end: cut }, footageFrom(cut)];
    const place = (more: object = {}) => titleForPreview({ ...plain, headline, leadText: lead, ...more }, { bgVideos: shots }, 78, captions, words);
    assert.equal(place().leaveAtMs, end, `${headline}: ${why}`);
    assert.equal(place({ durationMs: 4000 }).leaveAtMs, undefined, `${headline}: a chosen duration wins`);
    assert.deepEqual(titleForPreview(place(), { bgVideos: shots }, 78, captions, words), place(), "placing it again changes nothing");
  }
  const paused = [{ text: "ออมเงินแบบคนขี้ลืม", startMs: 0, endMs: 2000 }, { text: "ตั้งโอนอัตโนมัติ", startMs: 2600, endMs: 4400 }];
  assert.equal(titled("ออมเงินแบบคนขี้ลืม", "ออมเงิน", paused, [{ ...footage, end: 2.2 }, footageFrom(2.2)]).leaveAtMs, 2200, "nobody speaks yet: it stays with its picture");
  assert.equal(titled("ออมเงินแบบคนขี้ลืม", "ออมเงิน", paused, [{ ...footage, end: 2.7 }, footageFrom(2.7)]).leaveAtMs, 2000, "but never over the next line");
  assert.equal(titled("ร้านเงียบไปไหม", "", lines(["ร้านเงียบไปไหม", 1930])).topPercent, 14, "one line hangs as high as two do");
  assert.equal(low.shade, true);
  assert.equal(titled(...shop, [cardAt(0, 9)]).shade, undefined, "a card is not darkened");
  assert.equal(titled(...shop, [cardAt(5, 9)]).shade, true, "a presenter is footage, also without a scene of its own");
  assert.equal(titled(...shop, []).shade, true);
}
// One clip, one accent: the title takes the colour of the cards that come with it.
{
  const cards = (primaryColor: string, accentColor = "#F9FAFB", start = 5) => [{ ...footage, end: start }, {
    src: "motion://paper.quote-stamp", start, end: start + 3,
    motionTemplate: { templateId: "paper.quote-stamp", brandCi: { primaryColor, accentColor, backgroundColor: "#111827" } },
  }];
  const title = (headline: string, leadText: string, bgVideos: object[], opts: object) =>
    titleForPreview({ ...plain, headline, leadText, ...opts }, { bgVideos }, 78);
  const gold = cards("#F59E0B");
  for (const [headline, lead] of [
    ["ทำแบรนด์เล็ก เริ่มจากดูลูกค้าเลือก", "ทำแบรนด์เล็ก"], ["ออมวันละ 20 บาท", "ออมวันละ"], ["นอนไม่หลับทำไงดี?", ""],
    ["Notion กับ Trello เลือกอะไรดี", "Notion กับ Trello"], ["ลดค่าไฟ 300 บาทใน 7 วัน", "ลดค่าไฟ"], ["แมวไม่กินข้าว", ""],
  ]) {
    const placed = title(headline, lead, gold, { preset: "question-pill" });
    assert.equal(placed.accent, "#F59E0B", `${headline}: blue letters over gold cards turn gold`);
    assert.deepEqual(normalizeHeadlineHook(JSON.parse(JSON.stringify(placed)), 15_000)!.accent, placed.accent, "saved and opened again");
    assert.deepEqual(titleForPreview(placed, { bgVideos: gold }, 78), placed, "placing it again changes nothing");
    assert.equal(titleForPreview(placed, { bgVideos: [footage] }, 78).accent, undefined, "without the cards it is blue again");
  }
  const accent = (bgVideos: object[], opts: object) => title("ออมวันละ 20 บาท", "ออมวันละ", bgVideos, opts).accent;
  assert.equal(accent(cards("#FACC15"), { artDirection: "finance-clear", topPercent: 19 }), "#FACC15");
  assert.equal(accent(cards("#8B5CF6", "#38BDF8"), { artDirection: "ai-tech-doc", topPercent: 19 }), undefined, "cyan goes with one of the two");
  assert.equal(accent(cards("#D97706"), { artDirection: "thai-history", topPercent: 17 }), undefined, "gold and gold");
  assert.equal(accent(cards("#0EA5E9"), { artDirection: "life-drama", topPercent: 45 }), undefined, "cream goes with everything");
  assert.equal(accent(cards("#1F2937", "#F5F5F4"), { preset: "question-pill" }), undefined, "ink and paper are no accent");
  assert.equal(accent([{ ...footage }], { preset: "question-pill" }), undefined);
  assert.equal(accent(cards("#F59E0B", "#F9FAFB", 4.5), { preset: "question-pill" }), "#F59E0B", "the first card comes as the title leaves");
  assert.equal(accent(cards("#F59E0B", "#F9FAFB", 21), { preset: "question-pill" }), undefined, "a card nobody sees next to the title has no say");
  assert.equal(accent(gold, { preset: "question-pill", presetChosen: true }), undefined, "a colour somebody chose stays");
  const violet = accent(cards("#6D28D9"), { artDirection: "shop-review", topPercent: 48 })!;
  assert.match(violet, /^#[0-9a-f]{6}$/u);
  assert.ok(Number.parseInt(violet.slice(3, 5), 16) > 0x60, "a deep colour is lifted off the dark");

  const hook = { ...plain, headline: "ออมวันละ 20 บาท", leadText: "ออมวันละ" };
  const picked = applyHeadlineHookPatchWithFallback(hook, { preset: "question-pill" }, headlineSourceText, totalDurationMs);
  assert.equal(picked.presetChosen, true, "picked by hand");
  assert.equal(normalizeHeadlineHook(picked, totalDurationMs)?.presetChosen, true);
  assert.equal(applyHeadlineHookPatchWithFallback(picked, { headline: "ใหม่" }, headlineSourceText, totalDurationMs).presetChosen, true);
  assert.equal(applyHeadlineHookPatchWithFallback(picked, { ...picked, look: 2, presetChosen: undefined }, headlineSourceText, totalDurationMs).presetChosen, undefined, "undo hands back a whole title, it picks nothing");
  for (const id of ["news-fast", undefined]) {
    const styled = applyHeadlineHookPatchWithFallback(picked, { ...directTemplateTitle(picked, id), preset: "news" }, headlineSourceText, totalDurationMs);
    assert.equal(styled.presetChosen, undefined, "a template brings its own colours again");
  }
}
const numeric = { startMs: 5000, endMs: 8000, text: "เพิ่มขึ้น 35%" };
assert.equal(planStatCardsForCaptions([numeric], { enabled: true, look: 2 }).length, 1);
const lunchMoney = [["ถ้าทำข้าวไปเอง", 0, 1_400], ["ใช้แค่ 900 บาท", 1_500, 3_000], ["เหลือเก็บ", 6_000, 6_600], ["เดือนละ 2,100 บาท", 6_600, 9_000]].map(([text, startMs, endMs]) => ({ text, startMs, endMs })) as Parameters<typeof planStatCardsForCaptions>[0];
assert.ok(planStatCardsForCaptions(lunchMoney, { enabled: true, look: 2 }).some((card) => card.labelText === "เหลือเก็บเดือนละ"), "how often is said together with what the money is");
for (const text of ["เรื่องผีตอนกลางคืน", "ประวัติศาสตร์อยุธยา", "ละครชีวิต"]) {
  assert.deepEqual(planStatCardsForCaptions([{ startMs: 0, endMs: 3000, text }, numeric], { enabled: true, look: 2 }), []);
}
console.log(`PASS ${packs.length} template directions, editor parity, manual controls, face placement and stat cues`);
