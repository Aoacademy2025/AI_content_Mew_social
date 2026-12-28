/**
 * The rows beside a finished clip: which words stand with which picture (redesign step 4, `CONTEXT.md` "Clip Row").
 * Run: npm run verify:clip-rows
 */
import assert from "node:assert/strict";
import type { ClipRow, ClipWindow } from "../src/app/(dashboard)/video-editor/_v2/clip-session-types";
import type { V2Caption } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { clipRows } from "../src/lib/clip-rows";
import { CLIP_SAMPLES } from "./fixtures/clip-session";

const card = (startMs: number, endMs: number, text: string): V2Caption => ({ text, startMs, endMs });
const pictures = (...borders: number[]): ClipWindow[] => borders.slice(1).map((endMs, index) => ({
  index, startMs: borders[index], endMs, picture: { src: `/${index}.jpg`, still: true }, keyword: `k${index}`,
  enabled: true, edit: null, first: { state: "shown" },
}));
const rowsOf = (over: Partial<Parameters<typeof clipRows>[0]>) =>
  clipRows({ windows: [], captions: [], durationMs: 0, presenterSpans: [], ...over });
const texts = (rows: ClipRow[]) => rows.map((row) => row.text);
const spans = (rows: ClipRow[]) => rows.map((row) => [row.startMs, row.endMs]);
const noSpaces = (text: string) => text.replace(/\s/gu, "");

const checks: [string, () => void][] = [
  ["a picture and the words said while it is on screen", () => {
    const rows = rowsOf({
      windows: pictures(0, 3_000, 6_000), durationMs: 6_000,
      captions: [card(0, 1_500, "เปิดร้านกาแฟ"), card(1_500, 3_000, "วันแรก"), card(3_000, 6_000, "ลูกค้าเต็มร้าน")],
    });
    assert.deepEqual(rows[0], {
      index: 0, startMs: 0, endMs: 3_000, windowIndex: 0, picture: { src: "/0.jpg", still: true }, keyword: "k0",
      text: "เปิดร้านกาแฟวันแรก", captionIndexes: [0, 1], waits: false,
    });
    assert.deepEqual([rows.length, rows[1].text, rows[1].captionIndexes, rows[1].index], [2, "ลูกค้าเต็มร้าน", [2], 1]);
  }],
  ["words over a border belong to the picture they start in", () => {
    // Six words of about 500 ms. The border is inside the fourth one: that one still belongs to the first picture.
    const captions = [card(0, 3_000, "one two six ten red big")];
    const rows = rowsOf({ windows: pictures(0, 1_700, 3_000), captions, durationMs: 3_000 });
    assert.deepEqual(texts(rows), ["one two six ten", "red big"]);
    assert.deepEqual(rows.map((row) => row.captionIndexes), [[0], [0]], "the card is in both rows");

    const thai = "วันนี้เรามาทำกาแฟกันที่บ้าน";
    for (let border = 100; border < 3_000; border += 100) {
      const cut = rowsOf({ windows: pictures(0, border, 3_000), captions: [card(0, 3_000, thai)], durationMs: 3_000 });
      assert.equal(texts(cut).join(""), thai, "nothing is lost and nothing is said twice");
      assert.ok(!/^[ะ-ฺ็-๎ๆ]/u.test(cut[1].text), `a word is never cut: ${cut[1].text}`);
    }
    const last = rowsOf({ windows: pictures(0, 2_900, 5_000), captions: [card(2_500, 3_400, "กาแฟ")], durationMs: 5_000 });
    assert.deepEqual([texts(last), last[1].captionIndexes], [["กาแฟ", ""], []], "one word that runs over the border");
  }],
  ["a saved clip keeps the rows it had, a new one knows more words", () => {
    // "ภาษาอังกฤษ" was two words when the saved clip was made.
    const text = "อยากพูดภาษาอังกฤษให้คล่อง";
    const rows = (border: number, wordLook?: 2) => texts(rowsOf({
      windows: pictures(0, border, 3_000), captions: [card(0, 3_000, text)], durationMs: 3_000, wordLook,
    }));
    const borders = Array.from({ length: 28 }, (_, place) => 100 + place * 100);
    const cuts = (wordLook?: 2) => new Set(borders.map((border) => rows(border, wordLook)[0]));
    assert.ok(cuts().has("อยากพูดภาษา"), "a saved clip is cut where it was");
    assert.ok(!cuts(2).has("อยากพูดภาษา") && cuts(2).has("อยากพูดภาษาอังกฤษ"), "a new clip keeps the word whole");
    assert.ok(cuts().has("อยากพูดภาษา"), "one does not remember the other's words");
  }],
  ["a card over three pictures", () => {
    const rows = rowsOf({ windows: pictures(0, 1_000, 2_000, 3_000), captions: [card(0, 3_000, "aaaa bbbb cccc")], durationMs: 3_000 });
    assert.deepEqual([texts(rows), rows.map((row) => row.captionIndexes)], [["aaaa", "bbbb", "cccc"], [[0], [0], [0]]]);
  }],
  ["a picture without words has a row, an emptied card stays in its row", () => {
    const windows = pictures(0, 2_000, 4_000, 6_000);
    const rows = rowsOf({ windows, durationMs: 6_000, captions: [card(0, 2_000, "ก่อน"), card(4_000, 6_000, "  ")] });
    assert.deepEqual([texts(rows), rows.map((row) => row.captionIndexes)], [["ก่อน", "", ""], [[0], [], [1]]]);
  }],
  ["empty captions: every picture has its row, a clip without pictures has none", () => {
    assert.deepEqual(texts(rowsOf({ windows: pictures(0, 2_000, 4_000), durationMs: 4_000 })), ["", ""]);
    assert.deepEqual([rowsOf({}), rowsOf({ durationMs: 9_000 }), rowsOf({ durationMs: 9_000, presenterSpans: [{ startMs: 0, endMs: 9_000 }] })], [[], [], []]);
  }],
  ["no pictures at all: a row for each sentence", () => {
    const sentences = [card(0, 3_000, "ประโยคแรก"), card(3_000, 6_000, "ประโยคที่สอง"), card(6_000, 9_000, "ประโยคที่สาม")];
    assert.deepEqual(texts(rowsOf({ captions: sentences, durationMs: 9_200 })), sentences.map((item) => item.text));
    assert.deepEqual(spans(rowsOf({ captions: sentences, durationMs: 9_200 })), [[0, 3_000], [3_000, 6_000], [6_000, 9_200]], "no time between rows");

    const words = Array.from({ length: 24 }, (_, place) => card(place * 400, place * 400 + 400, `w${place}`));
    const short = rowsOf({ captions: words, durationMs: 9_600 });
    assert.ok(short.length >= 3 && short.every((row) => row.endMs - row.startMs >= 2_000), "cards of one word are not rows of one word");
    assert.deepEqual(short.flatMap((row) => row.captionIndexes), words.map((_, place) => place));

    const paused = rowsOf({ captions: [card(0, 900, "ใช่"), card(1_800, 3_000, "แต่ไม่ใช่วันนี้")], durationMs: 3_000 });
    assert.deepEqual([texts(paused), spans(paused)], [["ใช่", "แต่ไม่ใช่วันนี้"], [[0, 1_800], [1_800, 3_000]]], "a pause ends a sentence");
  }],
  ["the presenter at both ends", () => {
    const rows = rowsOf({
      windows: pictures(0, 5_000, 8_000, 13_000).slice(1, 2), durationMs: 13_000,
      presenterSpans: [{ startMs: 0, endMs: 5_000 }, { startMs: 8_000, endMs: 13_000 }],
      captions: [card(0, 2_500, "สวัสดีค่ะ"), card(2_500, 5_000, "วันนี้มีของดี"), card(5_000, 8_000, "ดูนี่สิ"), card(8_000, 10_500, "ลองดูนะคะ"), card(10_500, 13_000, "แล้วพบกัน")],
    });
    assert.deepEqual(rows.map((row) => row.windowIndex), [null, null, 1, null, null]);
    assert.deepEqual(texts(rows), ["สวัสดีค่ะ", "วันนี้มีของดี", "ดูนี่สิ", "ลองดูนะคะ", "แล้วพบกัน"]);
    assert.ok(rows.every((row) => row.windowIndex !== null || (row.picture === null && row.keyword === null && !row.waits)));
  }],
  ["the presenter over a picture, and a picture that is switched off", () => {
    const windows = pictures(0, 6_000, 9_000);
    const captions = [card(0, 3_000, "aaa"), card(3_000, 6_000, "bbb"), card(6_000, 9_000, "ccc")];
    const over = rowsOf({ windows, captions, durationMs: 9_000, presenterSpans: [{ startMs: 0, endMs: 3_000 }] });
    assert.deepEqual([over.map((row) => row.windowIndex), spans(over)], [[null, 0, 1], [[0, 3_000], [3_000, 6_000], [6_000, 9_000]]]);
    const off = rowsOf({ windows: [windows[0], { ...windows[1], enabled: false }], captions, durationMs: 9_000 });
    assert.deepEqual([off.map((row) => row.windowIndex), texts(off)], [[0, null], ["aaa bbb", "ccc"]]);
  }],
  ["borders that do not quite meet make no row of their own", () => {
    const windows = pictures(0, 3_000, 6_000);
    windows[0] = { ...windows[0], startMs: 120, endMs: 2_966.7 };
    windows[1] = { ...windows[1], endMs: 5_900 };
    const rows = rowsOf({ windows, durationMs: 6_000, captions: [card(0, 2_970, "first part"), card(2_970, 5_950, "second part"), card(5_950, 6_000, "end")] });
    assert.deepEqual([rows.map((row) => row.windowIndex), texts(rows)], [[0, 1], ["first part", "second part end"]]);
    assert.deepEqual([rows[0].startMs, rows[0].endMs === rows[1].startMs, rows[1].endMs], [0, true, 6_000]);
  }],
  ["a card that starts a blink before the picture changes belongs to the new picture", () => {
    // Pictures change on a frame, cards on a millisecond.
    const captions = [card(0, 2_970, "first part"), card(2_970, 6_000, "second part")];
    assert.deepEqual(texts(rowsOf({ windows: pictures(0, 3_000, 6_000), captions, durationMs: 6_000 })), ["first part", "second part"]);
    assert.deepEqual(texts(rowsOf({ windows: pictures(0, 3_100, 6_000), captions, durationMs: 6_000 })), ["first part second", "part"]);
  }],
  ["a time without a picture between two pictures has a row only when something is said", () => {
    const windows = pictures(0, 2_000, 4_000, 6_000).filter((item) => item.index !== 1);
    const said = [card(0, 2_000, "aaa"), card(2_000, 4_000, "bbb"), card(4_000, 6_000, "ccc")];
    assert.deepEqual(rowsOf({ windows, captions: said, durationMs: 6_000 }).map((row) => [row.windowIndex, row.text]), [[0, "aaa"], [null, "bbb"], [2, "ccc"]]);
    assert.deepEqual(rowsOf({ windows, captions: [said[0], said[2]], durationMs: 6_000 }).map((row) => row.windowIndex), [0, 2]);
  }],
  ["how the words of a row are joined", () => {
    const joined = (...parts: string[]) => rowsOf({
      windows: pictures(0, 9_000), durationMs: 9_000, captions: parts.map((text, place) => card(place * 1_000, place * 1_000 + 1_000, text)),
    })[0].text;
    assert.equal(joined("ร้านกาแฟ", "ของเรา"), "ร้านกาแฟของเรา", "Thai and Thai as the editor joins them");
    assert.equal(joined("ใช้", "iPhone 17", "ถ่าย", "4K"), "ใช้ iPhone 17 ถ่าย 4K");
    assert.equal(joined("ร้านกาแฟ ", " ของเรา"), "ร้านกาแฟ ของเรา", "a space that is there stays, and only one");
    assert.equal(joined("บรรทัดแรก\nบรรทัดสอง", "", "\u200b", "hello\u00a0\u00a0world "), "บรรทัดแรก บรรทัดสอง hello world ", "one line, and the space being typed");
  }],
  ["what waits: another picture or a moved joint", () => {
    const waits = (edit: ClipWindow["edit"]) =>
      rowsOf({ windows: [{ ...pictures(0, 2_000)[0], edit }], durationMs: 2_000 })[0].waits;
    assert.deepEqual([null, {}, { src: "/x.jpg", kind: "ai" as const }, { startSec: 1 }, { endSec: 2 }, { fit: "contain" as const }].map(waits),
      [false, false, true, true, true, false]);
  }],
  ["odd input: windows out of order or over each other, cards over each other, no length", () => {
    const [first, second, third] = pictures(0, 3_000, 6_000, 9_000);
    const captions = [card(0, 3_500, "aaa"), card(3_000, 6_000, "bbb"), card(6_000, 6_000, "ccc"), card(6_000, 9_500, "ddd")];
    const rows = rowsOf({
      windows: [third, first, { ...second, startMs: 2_500 }, { ...second, index: 9, startMs: 4_000, endMs: 4_000 }],
      captions, durationMs: 8_000, presenterSpans: [{ startMs: 9_000, endMs: 8_000 }],
    });
    assert.deepEqual([rows.map((row) => row.windowIndex), texts(rows)], [[0, 1, 2], ["aaa", "bbb", "ccc ddd"]]);
    rows.slice(1).forEach((row, place) => assert.equal(row.startMs, rows[place].endMs));
  }],
  ["the hand-made rows of every sample clip", () => {
    for (const [name, make] of Object.entries(CLIP_SAMPLES)) {
      const { session } = make();
      const rows = clipRows(session);
      assert.equal(rows.length, session.rows.length, name);
      rows.forEach((row, place) => {
        const { text, ...rest } = session.rows[place];
        const { text: own, ...ownRest } = row;
        // The joint of `movedJoint` went over words that the hand-made rows leave where they were.
        if (name === "movedJoint") {
          assert.deepEqual([row.startMs, row.endMs, row.waits, row.windowIndex], [rest.startMs, rest.endMs, rest.waits, rest.windowIndex], name);
          return;
        }
        assert.deepEqual(ownRest, rest, `${name}, row ${place}`);
        assert.equal(noSpaces(own), noSpaces(text), `${name}, row ${place}`);
      });
      assert.equal(noSpaces(texts(rows).join("")), noSpaces(texts(session.rows).join("")), name);
    }
  }],
  ["one very long clip: an hour of cards that never end at a picture", () => {
    const sentence = "ร้านกาแฟเล็กๆในซอยนี้มีลูกค้าเต็มร้านทุกวันเพราะเจ้าของจำชื่อได้หมด";
    const captions = Array.from({ length: 900 }, (_, place) => card(place * 4_000, place * 4_000 + 4_000, `${place} ${sentence}`));
    const windows = pictures(...Array.from({ length: 1_201 }, (_, place) => place * 3_000));
    const started = performance.now();
    const rows = rowsOf({ windows, captions, durationMs: 3_600_000 });
    const first = performance.now() - started;
    assert.equal(rows.length, 1_200);
    assert.equal(noSpaces(texts(rows).join("")), noSpaces(captions.map((item) => item.text).join("")));
    // A letter was typed: only the changed words are cut again.
    const typed = captions.map((item, place) => place === 450 ? { ...item, text: `${item.text}ก` } : item);
    const again = performance.now();
    rowsOf({ windows, captions: typed, durationMs: 3_600_000 });
    const second = performance.now() - again;
    console.log(`      ${rows.length} rows: ${first.toFixed(0)} ms at first, ${second.toFixed(0)} ms after a letter`);
    assert.ok(second < 150, `after a letter it took ${second} ms`);
  }],
];

let failed = 0;
for (const [name, run] of checks) {
  try {
    run();
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL  ${name}\n${error instanceof Error ? error.message : String(error)}\n`);
  }
}
console.log(`\n${failed ? "FAILED" : "PASS"}: ${checks.length - failed} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
