/**
 * Changing the words of one row of a clip, and the one "ย้อนกลับ" of the edit page (redesign step 4).
 * Run: npm run verify:clip-row-edit
 * The random edits print their seed. The same ones again: CLIP_ROW_SEED=<seed> npm run verify:clip-row-edit
 */
import assert from "node:assert/strict";
import * as React from "react";
import type {
  ClipRow, ClipSession, ClipSpan, ClipWindow, ClipWindowEdit, ClipWords,
} from "../src/app/(dashboard)/video-editor/_v2/clip-session-types";
import { enforceV2ExportCardLineBudget, type V2Caption } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import type { ClipHistory } from "../src/components/clip/clip-props";
import { useClipHistory } from "../src/components/clip/use-clip-history";
import { captionExportPreflight } from "../src/lib/caption-card-editing";
import { applyRowText as applyRowTextIn, rowTextOf } from "../src/lib/clip-row-edit";
import { cardParts as cardPartsIn, clipRows as clipRowsIn } from "../src/lib/clip-rows";
import { normalizeEditorExportDraft } from "../src/lib/editor-export-snapshot";
import { CURRENT_LOOK, withLookText, type Look } from "../src/lib/look";
import { sampleSession } from "./fixtures/clip-session";

/** All checks run twice: with the word rules of a clip made today, and with those of a saved one. */
let wordLook: Look | undefined;
const clipRows: typeof clipRowsIn = (clip) => clipRowsIn({ ...clip, wordLook });
const applyRowText: typeof applyRowTextIn = (edit) => applyRowTextIn({ ...edit, wordLook });
const cardParts: typeof cardPartsIn = (item, spans) => withLookText(wordLook, () => cardPartsIn(item, spans));

const LOOK = sampleSession().look;
const card = (startMs: number, endMs: number, text: string): V2Caption => ({ text, startMs, endMs });
const pictures = (...borders: number[]): ClipWindow[] => borders.slice(1).map((endMs, index) => ({
  index, startMs: borders[index], endMs, picture: null, keyword: null, enabled: true, edit: null, first: { state: "shown" },
}));

type Clip = ClipWords & { windows: ClipWindow[]; durationMs: number; presenterSpans: ClipSpan[] };
/** Every card has a colour of its own, so a colour that goes to other words is seen. */
const clipOf = (windows: ClipWindow[], captions: V2Caption[], presenterSpans: ClipSpan[] = []): Clip => ({
  windows, captions, presenterSpans,
  durationMs: Math.max(...windows.map((item) => item.endMs), ...captions.map((item) => item.endMs), ...presenterSpans.map((item) => item.endMs)),
  overrides: Object.fromEntries(captions.map((_, place) => [place, { textColor: `#${place}` }])),
});
const change = (clip: Clip, rowIndex: number, text: string): Clip =>
  ({ ...clip, ...applyRowText({ captions: clip.captions, overrides: clip.overrides, rows: clipRows(clip), rowIndex, text }) });
/** Text, start, end and colour of every card. */
const cards = (clip: Clip) => clip.captions.map((item, place) => [item.text, item.startMs, item.endMs, clip.overrides[place]?.textColor]);
const texts = (clip: Clip) => clipRows(clip).map((row) => row.text);

/** What has to hold after every change, whatever was typed. */
function assertRight(before: Clip, after: Clip, rowIndex: number, typed: string) {
  const [was, is] = [clipRows(before), clipRows(after)];
  const place = (row: ClipRow) => [row.startMs, row.endMs, row.windowIndex];
  assert.deepEqual(is.map(place), was.map(place), "the rows stay where they are");
  is.forEach((row, index) => assert.equal(row.text, index === rowIndex ? rowTextOf(typed) : was[index].text, `words of row ${index}`));

  const coloured = (clip: Clip, rows: ClipRow[]) => {
    const parts: string[][] = rows.map(() => []);
    clip.captions.forEach((item, index) => cardParts(item, rows).forEach(({ span, text }) =>
      parts[span].push(`${text.trim()} ${clip.overrides[index]?.textColor}`)));
    return parts;
  };
  const [own, others] = [coloured(after, is), coloured(before, was)];
  own.forEach((parts, index) => { if (index !== rowIndex) assert.deepEqual(parts, others[index], `cards and colours of row ${index}`); });

  const old = new Set(before.captions);
  after.captions.forEach((item, index) => {
    assert.ok(item.endMs >= item.startMs, "a card ends after it starts");
    if (index) assert.ok(item.startMs >= after.captions[index - 1].endMs, `card ${index} lies over the one before`);
    if (old.has(item)) return;
    const [{ span }, ...more] = cardParts(item, is);
    assert.equal(more.length, 0, "a changed card is in one row only");
    assert.ok(item.startMs >= is[span].startMs && item.endMs <= is[span].endMs, "a changed card leaves the time of its row");
    assert.ok(item.endMs > item.startMs, "a changed card can be seen");
  });
  assert.ok(after.captions === before.captions || is[rowIndex].text.trim() === "" || is[rowIndex].captionIndexes.every((index) => after.captions[index].text.trim()), "a row with words has no empty card");
  assert.ok(Object.keys(after.overrides).every((index) => after.captions[Number(index)]), "no colour without a card");

  assert.ok(normalizeEditorExportDraft({
    version: 1, captions: after.captions, originalCaptions: before.captions, cardLen: "sentence", subtitleConfig: LOOK, captionOverrides: after.overrides,
  }), "the server takes the cards");
}

/** One picture of three seconds with three cards, and one before and after it. */
const three = () => clipOf(pictures(0, 2_000, 5_000, 7_000), [
  card(0, 2_000, "เปิดร้านวันแรก"),
  card(2_000, 3_000, "ลูกค้าเต็ม"), card(3_000, 4_000, "ร้านกาแฟ"), card(4_000, 5_000, "ทุกวันเลย"),
  card(5_000, 7_000, "ขอบคุณมากค่ะ"),
]);
/** Two pictures of two seconds, and one card over the border: "one two" | "six ten". */
const shared = () => clipOf(pictures(0, 2_000, 4_000), [card(0, 1_000, "start"), card(1_000, 3_000, "one two six ten"), card(3_000, 4_000, "end")]);

const words: [string, () => void][] = [
  ["one letter: only the card it is in changes", () => {
    const clip = three();
    const after = change(clip, 1, "ลูกค้าเต็มร้านกาแฟสทุกวันเลย");
    assertRight(clip, after, 1, "ลูกค้าเต็มร้านกาแฟสทุกวันเลย");
    assert.deepEqual(cards(after), cards(clip).map((item, place) => place === 2 ? ["ร้านกาแฟส", 3_000, 4_000, "#2"] : item));
    for (const place of [0, 1, 3, 4]) assert.equal(after.captions[place], clip.captions[place], "the same card, not a copy");
  }],
  ["a word in the middle, and two places at once", () => {
    const clip = three();
    const after = change(clip, 1, "ลูกค้าแน่นร้านกาแฟทุกเช้าเลย");
    assertRight(clip, after, 1, "ลูกค้าแน่นร้านกาแฟทุกเช้าเลย");
    assert.deepEqual(cards(after).slice(1, 4), [["ลูกค้าแน่น", 2_000, 3_000, "#1"], ["ร้านกาแฟ", 3_000, 4_000, "#2"], ["ทุกเช้าเลย", 4_000, 5_000, "#3"]]);
    assert.equal(after.captions[2], clip.captions[2]);
  }],
  ["a change over the border of two cards goes into both", () => {
    const clip = three();
    const after = change(clip, 1, "ลูกค้าแน่นบ้านขนมทุกวันเลย");
    assertRight(clip, after, 1, "ลูกค้าแน่นบ้านขนมทุกวันเลย");
    assert.deepEqual(cards(after).slice(1, 4), [["ลูกค้าแน่น", 2_000, 3_000, "#1"], ["บ้านขนม", 3_000, 4_000, "#2"], ["ทุกวันเลย", 4_000, 5_000, "#3"]]);
  }],
  ["everything new: the same cards, cut between words", () => {
    const clip = three();
    const text = "วันนี้เรามาทำขนมปังกันที่บ้านง่ายมากๆ";
    const after = change(clip, 1, text);
    assertRight(clip, after, 1, text);
    assert.deepEqual(cards(after).slice(1, 4).map(([, ...rest]) => rest), cards(clip).slice(1, 4).map(([, ...rest]) => rest));
    const starts = [...new Intl.Segmenter("th", { granularity: "word" }).segment(text)].map((item) => item.index);
    let at = 0;
    for (const item of after.captions.slice(1, 4)) {
      assert.ok(starts.includes(at) && !item.text.startsWith("ๆ"), `cut inside a word: ${item.text}`);
      at += item.text.length;
    }
  }],
  ["much longer and much shorter", () => {
    const clip = three();
    const long = "ลูกค้าเต็ม".concat("และมาอีกเรื่อยๆ".repeat(40), "ทุกวันเลย");
    const longer = change(clip, 1, long);
    assertRight(clip, longer, 1, long);
    assert.deepEqual([longer.captions.length, longer.captions[3]], [5, clip.captions[3]]);
    const shorter = change(clip, 1, "ร้าน");
    assertRight(clip, shorter, 1, "ร้าน");
    assert.equal(shorter.captions.length, 3, "one word needs one card");
    assert.deepEqual(cards(shorter)[1].slice(0, 3), ["ร้าน", 2_000, 5_000], "it takes the time of the cards that became empty");
    const huge = change(clip, 1, "กาแฟ".repeat(5_000));
    assertRight(clip, huge, 1, "กาแฟ".repeat(5_000));
  }],
  ["a card that becomes empty joins its neighbour", () => {
    const clip = three();
    const middle = change(clip, 1, "ลูกค้าเต็มทุกวันเลย");
    assertRight(clip, middle, 1, "ลูกค้าเต็มทุกวันเลย");
    assert.deepEqual(cards(middle).slice(1), [["ลูกค้าเต็ม", 2_000, 4_000, "#1"], ["ทุกวันเลย", 4_000, 5_000, "#3"], ["ขอบคุณมากค่ะ", 5_000, 7_000, "#4"]]);
    const first = change(clip, 1, "ร้านกาแฟทุกวันเลย");
    assertRight(clip, first, 1, "ร้านกาแฟทุกวันเลย");
    assert.deepEqual(cards(first).slice(1, 3), [["ร้านกาแฟ", 2_000, 4_000, "#2"], ["ทุกวันเลย", 4_000, 5_000, "#3"]]);
  }],
  ["emptied: an empty row that the export asks about, and that can be filled again", () => {
    const clip = three();
    for (const nothing of ["", "   ", "\n"]) {
      const empty = change(clip, 1, nothing);
      assertRight(clip, empty, 1, nothing);
      assert.deepEqual(cards(empty)[1], ["", 2_000, 5_000, "#1"]);
      const blank = captionExportPreflight(empty.captions, true);
      assert.ok(!blank.ok && clipRows(empty)[1].captionIndexes.includes(blank.index), "the refused card is found in its row");
      const filled = change(empty, 1, "กลับมาแล้ว");
      assertRight(empty, filled, 1, "กลับมาแล้ว");
      assert.deepEqual([cards(filled)[1], captionExportPreflight(filled.captions, true).ok], [["กลับมาแล้ว", 2_000, 5_000, "#1"], true]);
    }
  }],
  ["line breaks, odd spaces and signs that nobody sees", () => {
    const clip = three();
    assert.equal(rowTextOf("  ลูกค้า\r\n\tเต็ม\u00a0\u3000ร้าน\u200bกาแฟ\ufeff  "), "ลูกค้า เต็ม ร้านกาแฟ ");
    for (const typed of ["ลูกค้าเต็ม\nร้านกาแฟทุกวันเลย", "ลูกค้าเต็ม  \u00a0 ร้านกาแฟ\tทุกวันเลย", "ลูกค้า\u200bเต็ม\u200bร้านกาแฟทุกวันเลย ", "\u0007 ลูกค้าเต็มร้านกาแฟทุกวันเลย"]) {
      assertRight(clip, change(clip, 1, typed), 1, typed);
    }
    const spaced = change(clip, 1, "ลูกค้าเต็ม ร้านกาแฟทุกวันเลย");
    assert.deepEqual(cards(spaced).slice(1, 3), [["ลูกค้าเต็ม ", 2_000, 3_000, "#1"], ["ร้านกาแฟ", 3_000, 4_000, "#2"]], "a space at the joint stays");
    const typing = change(clip, 4 - 2, "ขอบคุณมากค่ะ ");
    assert.equal(texts(typing)[2], "ขอบคุณมากค่ะ ", "a space can be typed at the end");
    const same = applyRowText({ captions: clip.captions, overrides: clip.overrides, rows: clipRows(clip), rowIndex: 1, text: " ลูกค้าเต็มร้านกาแฟทุกวันเลย" });
    assert.ok(same.captions === clip.captions && same.overrides === clip.overrides, "nothing changed: nothing to save");
  }],
  ["numbers, English names and signs", () => {
    const clip = clipOf(pictures(0, 4_000, 6_000), [card(0, 1_000, "ใช้"), card(1_000, 2_000, "iPhone 17"), card(2_000, 4_000, "ราคา 39,900 บาท"), card(4_000, 6_000, "OK 👍🏽")]);
    assert.equal(texts(clip)[0], "ใช้ iPhone 17 ราคา 39,900 บาท");
    const price = change(clip, 0, "ใช้ iPhone 17 ราคา 41,900.50 บาท");
    assertRight(clip, price, 0, "ใช้ iPhone 17 ราคา 41,900.50 บาท");
    assert.deepEqual(price.captions.map((item) => item.text), ["ใช้", "iPhone 17", "ราคา 41,900.50 บาท", "OK 👍🏽"]);
    const glued = change(clip, 0, "ใช้ iPhone 17ราคา 39,900 บาท");
    assertRight(clip, glued, 0, "ใช้ iPhone 17ราคา 39,900 บาท");
    const emoji = change(clip, 1, "OK 👍🏿 👨‍👩‍👧");
    assertRight(clip, emoji, 1, "OK 👍🏿 👨‍👩‍👧");
    const time = change(clip, 0, "เปิด 08:30 น. ถึง 1,250.50 กม. กับ Hero AI Studio v2.0");
    assertRight(clip, time, 0, "เปิด 08:30 น. ถึง 1,250.50 กม. กับ Hero AI Studio v2.0");
    assert.ok(time.captions.some((item) => item.text.includes("08:30 น.")), "a time of day stays whole");
  }],
  ["a row that shares a card with the next one", () => {
    const clip = shared();
    assert.deepEqual(texts(clip), ["start one two", "six ten end"]);
    const other = change(clip, 0, "began one two");
    assertRight(clip, other, 0, "began one two");
    assert.equal(other.captions[1], clip.captions[1], "the shared card is left alone while its words are");

    const left = change(clip, 0, "start one three");
    assertRight(clip, left, 0, "start one three");
    assert.deepEqual(cards(left), [["start", 0, 1_000, "#0"], ["one three", 1_000, 2_000, "#1"], ["six ten", 2_000, 3_000, "#1"], ["end", 3_000, 4_000, "#2"]]);
    const right = change(clip, 1, "seven ten end");
    assertRight(clip, right, 1, "seven ten end");
    assert.deepEqual(cards(right).slice(1, 3), [["one two", 1_000, 2_000, "#1"], ["seven ten", 2_000, 3_000, "#1"]]);

    for (const rowIndex of [0, 1]) assertRight(clip, change(clip, rowIndex, ""), rowIndex, "");
    const alone = change(clip, 0, "start");
    assertRight(clip, alone, 0, "start");
    assert.deepEqual(cards(alone).slice(0, 2), [["start", 0, 2_000, "#0"], ["six ten", 2_000, 3_000, "#1"]]);
    const took = change(clip, 0, "one two");
    assertRight(clip, took, 0, "one two");
    assert.deepEqual(cards(took).slice(0, 2), [["one two", 0, 2_000, "#1"], ["six ten", 2_000, 3_000, "#1"]], "taking over time cuts it too");
  }],
  ["a card over three rows is cut at both borders", () => {
    const clip = clipOf(pictures(0, 1_000, 2_000, 3_000), [card(0, 3_000, "aaaa bbbb cccc")]);
    const after = change(clip, 1, "dd");
    assertRight(clip, after, 1, "dd");
    assert.deepEqual(cards(after), [["aaaa", 0, 1_000, "#0"], ["dd", 1_000, 2_000, "#0"], ["cccc", 2_000, 3_000, "#0"]]);
  }],
  ["a changed last word that runs over the border can still be read", () => {
    const clip = clipOf(pictures(0, 2_000, 4_000), [card(0, 1_900, "aaa"), card(1_900, 2_900, "bbb"), card(2_900, 4_000, "ccc")]);
    const after = change(clip, 0, "aaa bbbbb");
    assertRight(clip, after, 0, "aaa bbbbb");
    assert.deepEqual(cards(after).slice(0, 2), [["aaa", 0, 1_700, "#0"], ["bbbbb", 1_700, 2_000, "#1"]]);
  }],
  ["words for a picture that had none", () => {
    const quiet = clipOf(pictures(0, 2_000, 4_000, 6_000), [card(0, 2_000, "ก่อน"), card(4_000, 6_000, "หลัง")]);
    const after = change(quiet, 1, "ระหว่าง");
    assertRight(quiet, after, 1, "ระหว่าง");
    assert.deepEqual(cards(after), [["ก่อน", 0, 2_000, "#0"], ["ระหว่าง", 2_000, 4_000, undefined], ["หลัง", 4_000, 6_000, "#1"]]);
    assert.equal(change(quiet, 1, " ").captions, quiet.captions, "still nothing");

    const late = clipOf(pictures(0, 2_000, 4_000), [card(0, 2_500, "ก่อนหน้านี้")]);
    late.windows.push({ ...pictures(4_000, 6_000)[0], index: 2 });
    late.durationMs = 6_000;
    assertRight(late, change(late, 2, "ตอนจบ"), 2, "ตอนจบ");
    const covered = clipOf(pictures(0, 1_000, 2_000, 4_000), [card(0, 3_000, "aaaaaaaaaaaa")]);
    assertRight(covered, change(covered, 1, "bbb"), 1, "bbb");
    // "extraordinarily" begins in the first picture and ends in the third: nothing is said in the second.
    const long = clipOf(pictures(0, 1_500, 2_000, 4_000), [card(0, 4_000, "an extraordinarily good day")]);
    assert.deepEqual(texts(long), ["an extraordinarily", "", "good day"]);
    const between = change(long, 1, "yes");
    assertRight(long, between, 1, "yes");
    assert.deepEqual(cards(between), [["an extraordinarily", 0, 1_500, "#0"], ["yes", 1_500, 2_000, "#0"], ["good day", 2_000, 4_000, "#0"]]);
    const nothing: Clip = { ...clipOf(pictures(0, 2_000), []), durationMs: 2_000 };
    assertRight(nothing, change(nothing, 0, "คำแรก"), 0, "คำแรก");
  }],
  ["cards over each other in the old words, and a row that is not there", () => {
    const clip = clipOf(pictures(0, 3_000, 6_000), [card(0, 3_600, "aaa bbb"), card(3_000, 6_000, "ccc ddd")]);
    for (const rowIndex of [0, 1]) {
      const after = change(clip, rowIndex, "eee");
      assert.equal(texts(after)[rowIndex], "eee");
      assert.equal(texts(after)[1 - rowIndex], texts(clip)[1 - rowIndex]);
    }
    assert.equal(change(clip, 7, "x").captions, clip.captions);
    const stale = applyRowText({ captions: [], overrides: {}, rows: clipRows(clip), rowIndex: 0, text: "x" });
    assert.deepEqual(stale.captions.map((item) => item.text), ["x"]);
  }],
];

// ── 1,000 random edits ─────────────────────────────────────────────────────

const SEED = Number(process.env.CLIP_ROW_SEED ?? 20261225);
/** mulberry32 */
function randomFrom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const POOL = [
  "ร้าน", "กาแฟ", "ลูกค้า", "เต็ม", "ทุกวัน", "เจ้าของ", "จำ", "ชื่อ", "ได้", "หมด", "ความสัมพันธ์", "การบ้าน", "เล็กๆ", "น้ำ", "ที่", "ไม่",
  "คอมเมนต์", "แอดมิน", "เป็นกลุ่ม", "ค่ะ", "iPhone 17", "Hero AI", "TikTok", "39,900", "08:30 น.", "50%", "OK", "don't", "👍🏽", "ดร. สมชาย", "(จริง)", "“ดี”",
] as const;
const ODD = [" ", "  ", "\n", "\u00a0", "\t", "\u200b", ""];

words.push([`1,000 random edits, seed ${SEED}`, () => {
  const random = randomFrom(SEED);
  const upTo = (most: number) => Math.floor(random() * (most + 1));
  const some = <T,>(items: readonly T[]) => items[upTo(items.length - 1)];
  const say = (count: number) => Array.from({ length: count }, () => some(POOL)).join(some(["", " ", ""]));
  const randomClip = (): Clip => {
    let at = 0;
    const captions = Array.from({ length: 4 + upTo(24) }, () => {
      const startMs = at + (random() < .15 ? upTo(900) : 0);
      const text = random() < .04 ? "" : say(1 + upTo(some([0, 2, 7])));
      at = startMs + 180 + upTo(200) + text.length * (30 + upTo(60));
      return card(startMs, at, text);
    });
    const borders = [0];
    while (borders[borders.length - 1] < at - 1_500) borders.push(borders[borders.length - 1] + 900 + upTo(4_000));
    borders[borders.length - 1] = at;
    const windows = random() < .15 || borders.length < 2 ? [] : pictures(...borders).filter(() => random() < .9);
    const presenterSpans = random() < .3 ? [{ startMs: 0, endMs: Math.round(at / 4) }, { startMs: Math.round(at * .8), endMs: at }] : [];
    return { ...clipOf(windows, captions, presenterSpans), durationMs: at + upTo(200) };
  };
  const typedOver = (text: string) => {
    const [from, to] = [upTo(text.length), upTo(text.length)].sort((left, right) => left - right);
    switch (upTo(8)) {
      case 0: return "";
      case 1: return say(1 + upTo(12));
      case 2: return text.slice(0, from) + some([..."กเ่ะa1 ๆ"]) + text.slice(from);
      case 3: return text.slice(0, from) + text.slice(from + 1);
      case 4: return text.slice(0, from) + text.slice(to);
      case 5: return text.slice(0, from) + say(1 + upTo(2)) + text.slice(to);
      case 6: return text.split(" ").join(some(ODD)) + some(ODD);
      case 7: return `${some(ODD)}${text}${some(ODD)}${say(10 + upTo(30))}`;
      default: return text.replace(some(POOL), say(1)).replace(some(POOL), say(1));
    }
  };
  let clip = randomClip();
  let shares = 0;
  for (let edit = 0; edit < 1_000; edit += 1) {
    if (edit % 8 === 0) for (clip = randomClip(); !clipRows(clip).length;) clip = randomClip();
    const rows = clipRows(clip);
    const rowIndex = upTo(rows.length - 1);
    const typed = typedOver(rows[rowIndex].text);
    const after = change(clip, rowIndex, typed);
    if (after.captions.length > clip.captions.length) shares += 1;
    try {
      assertRight(clip, after, rowIndex, typed);
      const shown = enforceV2ExportCardLineBudget(after.captions, after.overrides, null, null, "sentence", 80).captions;
      assert.equal(shown.map((item) => item.text).join("").replace(/\s/gu, ""), after.captions.map((item) => item.text).join("").replace(/\s/gu, ""), "the export cuts the same words");
    } catch (error) {
      console.error(`      edit ${edit}, row ${rowIndex} of ${rows.length}\n      was   ${JSON.stringify(rows[rowIndex])}\n      typed ${JSON.stringify(typed)}\n      cards ${JSON.stringify(cards(clip))}\n      now   ${JSON.stringify(cards(after))}`);
      throw error;
    }
    clip = after;
  }
  assert.ok(shares > 50, `only ${shares} edits cut a shared card or filled an empty row`);
}]);

// ── The steps of a visit ───────────────────────────────────────────────────

type Hooks = { value: unknown }[];
/** Runs one hook without a browser: state, refs, memo and layout effects, as often as something was set. */
function mount<Input, Output>(hook: (input: Input) => Output, input: () => Input) {
  const slots: Hooks = [];
  let at = 0;
  let dirty = false;
  let effects: (() => void)[] = [];
  const slot = <T,>(make: () => T) => (slots[at] ??= { value: make() }, slots[at++] as { value: T });
  const dispatcher = {
    useState: (first: unknown) => {
      const kept = slot<unknown>(() => typeof first === "function" ? (first as () => unknown)() : first);
      return [kept.value, (next: unknown) => {
        const value = typeof next === "function" ? (next as (now: unknown) => unknown)(kept.value) : next;
        if (!Object.is(value, kept.value)) { kept.value = value; dirty = true; }
      }];
    },
    useRef: (first: unknown) => slot(() => ({ current: first })).value,
    useMemo: (make: () => unknown, deps: unknown[]) => {
      const kept = slot<{ made: unknown; deps: unknown[] }>(() => ({ made: make(), deps }));
      if (deps.some((item, place) => !Object.is(item, kept.value.deps[place]))) kept.value = { made: make(), deps };
      return kept.value.made;
    },
    useLayoutEffect: (run: () => void) => { effects.push(run); },
  };
  const inside = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const view = { result: undefined as Output, renders: 0, render: () => {
    let left = 10;
    do {
      assert.ok(left-- > 0, "the hook never comes to rest");
      [at, dirty, effects] = [0, false, []];
      const outside = inside.H;
      inside.H = dispatcher;
      try { view.result = hook(input()); } finally { inside.H = outside; }
      view.renders += 1;
      effects.forEach((run) => run());
    } while (dirty);
  } };
  view.render();
  return view;
}

/** A clip that can be changed, with the setters as the session has them. `outside` is anything that is not the page. */
function visit(over: Partial<ClipSession> = {}) {
  const clip = three();
  let state: ClipSession = { ...sampleSession(), ...clip, headline: { ...sampleSession().headline, headline: "พาดหัว" }, baseJobId: "base-1", ...over };
  const saved: string[] = [];
  let next: Partial<ClipSession> = {};
  const set = (name: string, change: Partial<ClipSession>) => { saved.push(name); next = { ...next, ...change }; };
  const newest = <Key extends keyof ClipSession>(key: Key): ClipSession[Key] => (key in next ? next : state)[key] as ClipSession[Key];
  const edited = (entries: ClipWindowEdit[]) => newest("windows").map((window) => {
    const entry = entries.find((item) => item.index === window.index);
    return entry ? { ...window, edit: entry.edit } : window;
  });
  const setters: Partial<ClipSession> = {
    setWords: (value) => set("words", value),
    setPicture: (index, choice) => {
      if (state.puttingPicturesIn) return false;
      const kept = newest("windows").find((window) => window.index === index)?.edit;
      set("picture", { windows: edited([{ index, edit: { ...kept, src: choice.kind === "original" ? "/first.jpg" : choice.src } }]) });
      return true;
    },
    setWindowEdits: (entries) => set("windows", { windows: edited(entries) }),
    moveJoint: (leftIndex, targetMs) => {
      const [left, right] = [state.windows[leftIndex], state.windows[leftIndex + 1]];
      if (state.puttingPicturesIn || !left || !right) return null;
      if (targetMs !== left.endMs) set("joint", { windows: edited([
        { index: leftIndex, edit: { ...left.edit, endSec: targetMs / 1_000 } }, { index: leftIndex + 1, edit: { ...right.edit, startSec: targetMs / 1_000 } },
      ]) });
      return targetMs;
    },
    setLook: (patch) => set("look", { look: { ...newest("look"), ...patch } }),
    setHeadline: (patch) => set("headline", { headline: { ...newest("headline"), ...patch } }),
    setLogo: (logo) => set("logo", { logo }),
    setMusic: (patch) => set("music", { music: patch
      ? { ...state.music, changed: true, value: { ...state.music.value, ...patch } }
      : { ...state.music, changed: false, value: sampleSession().music.value } }),
  };
  const render = () => { state = { ...state, ...next, ...setters, ...("logoFile" in over ? { logoFile: over.logoFile } : {}) }; next = {}; state = { ...state, rows: clipRows(state) }; };
  render();
  const view = mount(useClipHistory, () => state);
  /** What the browser does: the page calls, then everything is drawn again. */
  const act = <T,>(run: (edits: ClipHistory["edits"]) => T): T => { const answer = run(view.result.edits); render(); view.render(); return answer; };
  return {
    get now() { return state; },
    get history() { return view.result; },
    saved, act,
    type: (rowIndex: number, ...typed: string[]) => typed.forEach((text) => act((edits) => edits.setRowText(rowIndex, text))),
    undo: () => act(() => view.result.undo()),
    outside: (change: Partial<ClipSession>) => { next = { ...next, ...change }; render(); view.render(); },
    row: (rowIndex: number) => state.rows[rowIndex].text,
  };
}
const NEW_PICTURE = { kind: "stock", src: "/new.mp4", keyword: "กาแฟ", clipDuration: 5 } as const;

const steps: [string, () => void | Promise<void>][] = [
  ["every kind of change is one step, saved through the session, and goes back in order", () => {
    const page = visit();
    const keep = () => ({
      captions: page.now.captions, edits: page.now.windows.map((window) => window.edit), look: page.now.look,
      headline: page.now.headline, logo: page.now.logo, music: page.now.music,
    });
    const logo = { enabled: true, assetId: "a", position: "top-right", sizePct: 18, opacity: .9 } as const;
    const presses: ((edits: ClipHistory["edits"]) => unknown)[] = [
      (edits) => edits.setRowText(0, "เปิดร้านวันที่สอง"),
      (edits) => edits.setPicture(1, NEW_PICTURE),
      (edits) => edits.moveJoint(0, 2_400),
      // The sample has no `sfxMode`: a step back takes it away again.
      (edits) => edits.setLook({ preset: "beast", fontWeight: 900, sfxMode: "subtle" }),
      (edits) => edits.setHeadline({ enabled: false }),
      (edits) => edits.setLogo(logo),
      (edits) => edits.setLogo({ ...logo, position: "top-left" }),
      (edits) => edits.setMusic({ track: null }),
      (edits) => edits.setMusic({ track: "/music/b.mp3" }),
      (edits) => edits.setMusic(null),
    ];
    assert.equal(page.history.canUndo, false);
    page.undo();
    assert.deepEqual(page.saved, [], "nothing to go back to");
    const seen = [keep()];
    for (const press of presses) { page.act(press); seen.push(keep()); }
    while (seen.length > 1) {
      seen.pop();
      assert.equal(page.history.canUndo, true);
      const calls: number = page.saved.length;
      page.undo();
      assert.equal(page.saved.length, calls + 1, "a step back is saved like any change");
      const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
      assert.deepEqual(plain(keep()), plain(seen[seen.length - 1]), `back to step ${seen.length - 1}`);
    }
    assert.equal(page.history.canUndo, false);
  }],
  ["typing in one row is one step until another row or tool is touched", () => {
    const page = visit();
    page.type(0, "เปิดร้านวันแรกจ", "เปิดร้านวันแรกจ้", "เปิดร้านวันแรกจ้า");
    page.type(2, "ขอบคุณ", "ขอบคุณครับ");
    page.type(0, "เปิดร้าน", "เปิด");
    page.undo();
    assert.deepEqual([page.row(0), page.row(2)], ["เปิดร้านวันแรกจ้า", "ขอบคุณครับ"]);
    page.undo();
    assert.deepEqual([page.row(0), page.row(2)], ["เปิดร้านวันแรกจ้า", "ขอบคุณมากค่ะ"]);
    page.type(0, "ใหม่");
    page.act((edits) => edits.setLook({ preset: "beast" }));
    page.type(0, "ใหม่กว่า");
    page.undo();
    assert.deepEqual([page.row(0), page.now.look.preset], ["ใหม่", "beast"]);
    page.undo(); page.undo(); page.undo();
    assert.deepEqual([page.row(0), page.now.look.preset, page.history.canUndo], ["เปิดร้านวันแรก", "box-rounded", false]);

    page.act((edits) => edits.setHeadline({ headline: "ก" }));
    page.act((edits) => edits.setHeadline({ headline: "กา" }));
    page.act((edits) => edits.setHeadline({ preset: "banner" }));
    page.undo();
    assert.equal(page.now.headline.headline, "กา");
    page.undo();
    assert.deepEqual([page.now.headline.headline, page.history.canUndo], ["พาดหัว", false], "typing the headline too");

    // Without words the headline is off. The first letter switches it on again, in the same typing.
    page.act((edits) => edits.setHeadline({ headline: "" }));
    page.act((edits) => edits.setHeadline({ headline: "ก", enabled: true }));
    page.act((edits) => edits.setHeadline({ headline: "กา" }));
    page.undo();
    page.undo();
    assert.deepEqual([page.now.headline.headline, page.now.headline.enabled, page.history.canUndo], ["พาดหัว", true, false]);
    page.act((edits) => edits.setHeadline({ headline: "ก" }));
    page.act((edits) => edits.setHeadline({ enabled: false }));
    page.undo();
    assert.deepEqual([page.now.headline.headline, page.now.headline.enabled], ["ก", true], "switched off by its own choice: a step of its own");
  }],
  ["while a row is typed its words are measured against how it was, not against the last letter", () => {
    const page = visit();
    const before = page.now.captions;
    page.type(1, "", "ล", "ลูกค้าเต็มร้านขนมทุกวันเลย");
    assert.deepEqual(page.now.captions.map((item) => item.text).slice(1, 4), ["ลูกค้าเต็ม", "ร้านขนม", "ทุกวันเลย"]);
    assert.deepEqual([page.now.captions[1], page.now.captions[3]], [before[1], before[3]]);
    page.type(1, "ลูกค้าเต็มร้านกาแฟทุกวันเลย");
    assert.equal(page.now.captions, before, "typed back to how it was");
    assert.equal(page.history.canUndo, false, "then there is no step");
  }],
  ["two changes before the page is drawn again", () => {
    const page = visit();
    page.act((edits) => { edits.setRowText(0, "หนึ่ง"); edits.setRowText(2, "สอง"); });
    assert.deepEqual([page.row(0), page.row(2)], ["หนึ่ง", "สอง"]);
    page.undo();
    assert.deepEqual([page.row(0), page.row(2)], ["หนึ่ง", "ขอบคุณมากค่ะ"]);
  }],
  ["a press that changes nothing is no step", () => {
    const page = visit();
    page.type(0, "เปิดร้านวันแรก");
    page.act((edits) => {
      edits.setLook({ preset: page.now.look.preset }); edits.setHeadline({ enabled: true }); edits.setLogo(null); edits.setMusic(null);
      edits.setMusic({ volume: page.now.music.value.volume }); edits.setPicture(0, { kind: "original" });
      assert.equal(edits.moveJoint(0, 2_000), 2_000);
      assert.equal(edits.moveJoint(2, 6_000), null);
    });
    assert.deepEqual([page.history.canUndo, page.saved], [false, []]);
  }],
  ["swap, download, change a word, two presses: only the word goes back", () => {
    const page = visit();
    page.type(2, "ก่อนเปลี่ยนภาพ");
    page.act((edits) => edits.setPicture(1, NEW_PICTURE));
    page.outside({ puttingPicturesIn: true });
    assert.equal(page.history.canUndo, false, "the pictures are being put in");
    page.undo();
    page.type(0, "ระหว่างนั้น");
    assert.equal(page.history.canUndo, true);
    page.outside({ puttingPicturesIn: false, baseJobId: "base-2", windows: page.now.windows.map((window) => ({ ...window, edit: null })) });
    page.type(0, "หลังจากนั้น");
    page.undo();
    assert.equal(page.row(0), "เปิดร้านวันแรก");
    assert.equal(page.history.canUndo, false);
    const calls = page.saved.length;
    page.undo();
    assert.deepEqual([page.saved.length, page.row(2), page.now.windows[1].edit], [calls, "ก่อนเปลี่ยนภาพ", null]);
  }],
  ["a joint too, also when the base is not known for a moment; without new pictures nothing ends", () => {
    const page = visit();
    page.act((edits) => edits.moveJoint(0, 2_500));
    page.outside({ baseJobId: null });
    page.outside({ baseJobId: "base-1" });
    assert.equal(page.history.canUndo, true, "the same base again");
    page.outside({ baseJobId: null });
    page.outside({ baseJobId: "base-2" });
    assert.equal(page.history.canUndo, false);
  }],
  ["pictures that could not be put in can still go back", () => {
    const page = visit();
    page.act((edits) => edits.setPicture(1, NEW_PICTURE));
    page.outside({ puttingPicturesIn: true });
    page.act((edits) => edits.setPicture(1, { ...NEW_PICTURE, src: "/refused.mp4" }));
    page.outside({ puttingPicturesIn: false });
    page.undo();
    assert.deepEqual([page.now.windows[1].edit, page.history.canUndo], [null, false]);
  }],
  ["a picture that comes while others are put in is no step; given again it is one, and goes back alone", () => {
    const page = visit();
    const put = (index: number, src: string) => page.act((edits) => edits.setPicture(index, { ...NEW_PICTURE, src }));
    assert.equal(put(1, "/new.mp4"), true);
    page.outside({ puttingPicturesIn: true });
    const calls = page.saved.length;
    assert.deepEqual([put(0, "/late.mp4"), page.saved.length, page.now.windows[0].edit, page.history.canUndo], [false, calls, null, false], "not now");
    page.outside({ puttingPicturesIn: false, baseJobId: "base-2", windows: page.now.windows.map((window) => ({ ...window, edit: null })) });
    assert.equal(page.history.canUndo, false, "nor is there a step of it after that");
    assert.deepEqual([put(0, "/late.mp4"), page.history.canUndo], [true, true]);
    assert.deepEqual([put(0, "/late.mp4"), page.saved.length], [true, calls + 1], "it is there already: taken, and nothing changes");
    page.undo();
    assert.deepEqual([page.now.windows[0].edit, page.history.canUndo], [null, false]);
    // The clip itself says no, for a reason the page does not know.
    const other = visit();
    other.outside({ puttingPicturesIn: false });
    assert.equal(other.act((edits) => { other.now.setPicture = () => false; return edits.setPicture(0, NEW_PICTURE); }), false);
    assert.equal(other.history.canUndo, false);
  }],
  ["what an AI agent did is never undone", () => {
    const page = visit();
    page.type(0, "ของฉัน");
    page.act((edits) => edits.setLook({ preset: "beast" }));
    page.act((edits) => edits.setHeadline({ headline: "ของฉัน" }));
    page.act((edits) => edits.setMusic({ track: null }));
    page.act((edits) => edits.setPicture(0, NEW_PICTURE));
    const { captions } = page.now;
    page.outside({ captions: captions.map((item) => ({ ...item })), windows: page.now.windows.map((window) => ({ ...window })), save: "saved", draftRevision: 4 });
    assert.equal(page.history.canUndo, true, "the same words read again are no change");
    page.outside({
      captions: captions.map((item, place) => place === 4 ? { ...item, text: "ของเอเจนต์" } : item),
      headline: { ...page.now.headline, headline: "ของเอเจนต์" },
      music: { ...page.now.music, value: { ...page.now.music.value, track: "/agent.mp3" } },
      windows: page.now.windows.map((window) => window.index === 2 ? { ...window, edit: { src: "/agent.jpg", kind: "ai" } } : window),
      draftRevision: 5, agentChanges: { windows: [2], text: [{ startMs: 5_000, endMs: 7_000 }], other: ["headline", "music"] },
    });
    page.undo();
    assert.deepEqual([page.now.look.preset, page.history.canUndo], ["box-rounded", false], "only the look was not touched by the agent");
    assert.deepEqual([page.row(0), page.row(2), page.now.headline.headline, page.now.music.value.track, page.now.windows[2].edit?.src],
      ["ของฉัน", "ของเอเจนต์", "ของเอเจนต์", "/agent.mp3", "/agent.jpg"]);
    page.type(2, "ของฉันอีกที");
    page.undo();
    assert.equal(page.row(2), "ของเอเจนต์", "back to the words of the agent, not behind them");
  }],
  ["back to before the agent: no step is left that could write its values again", () => {
    const page = visit({ draftRevision: 5, agentChanges: { windows: [], text: [], other: ["look"] }, look: { ...sampleSession().look, preset: "beast" } });
    page.type(0, "ของฉัน");
    page.act((edits) => edits.setLook({ preset: "stroke" }));
    page.history.startAgain();
    page.outside({ look: sampleSession().look, agentChanges: null, draftRevision: 6 });
    assert.equal(page.history.canUndo, false);
    page.undo();
    assert.equal(page.now.look.preset, sampleSession().look.preset);
    page.type(0, "ของฉันอีกที");
    page.undo();
    assert.deepEqual([page.row(0), page.history.canUndo], ["ของฉัน", false], "typing begins a new step");
  }],
  ["an agent writes while a row is being typed: the next letter starts from its words", () => {
    const page = visit();
    page.type(0, "ของ");
    page.outside({ captions: page.now.captions.map((item, place) => place === 4 ? { ...item, text: "ของเอเจนต์" } : item) });
    page.type(0, "ของฉัน");
    assert.deepEqual([page.row(0), page.row(2)], ["ของฉัน", "ของเอเจนต์"]);
    page.undo();
    assert.deepEqual([page.row(0), page.row(2), page.history.canUndo], ["ของ", "ของเอเจนต์", false]);
  }],
  ["a new logo file is a step only when it worked", async () => {
    let works = false;
    const page = visit({ logoFile: { asset: null, loading: false, saving: false, error: null, upload: async () => {
      if (works) page.outside({ logo: { enabled: true, assetId: "new", position: "top-right", sizePct: 18, opacity: .9 } });
      return works;
    } } });
    const file = new File(["x"], "logo.png");
    assert.equal(await page.act((edits) => edits.uploadLogo(file)), false);
    page.outside({});
    assert.equal(page.history.canUndo, false);
    works = true;
    assert.equal(await page.act((edits) => edits.uploadLogo(file)), true);
    page.outside({});
    assert.deepEqual([page.now.logo?.assetId, page.history.canUndo], ["new", true]);
    page.undo();
    assert.deepEqual([page.now.logo, page.history.canUndo], [null, false]);
  }],
  ["another clip has no steps yet, and the setters stay the same ones", () => {
    const page = visit();
    const { edits, undo } = page.history;
    page.type(0, "ใหม่");
    assert.ok(page.history.edits === edits && page.history.undo === undo, "150 rows are not drawn again for each letter");
    page.outside({ projectId: "other-clip" });
    assert.equal(page.history.canUndo, false);
  }],
];

let failed = 0;
const looks: (Look | undefined)[] = [CURRENT_LOOK, undefined];
const checks = looks.flatMap((look) => [...words, ...steps].map(([name, run]) =>
  [look ? name : `${name} (saved clip)`, async () => { wordLook = look; await run(); }] as const));
async function main() {
  for (const [name, run] of checks) {
    try {
      await run();
      console.log(`  ok  ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL  ${name}\n${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
  console.log(`\n${failed ? "FAILED" : "PASS"}: ${checks.length - failed} checks, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();
