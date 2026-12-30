/**
 * "แยกตรงเส้นแดง" (`splitCaptionAt`): where a card is cut when the red line says when.
 * Run: node --conditions=react-server --import tsx scripts/verify-caption-split-at.ts
 */
import assert from "node:assert/strict";
import { splitCaptionAt, type V2Caption } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { loanwordSpans } from "../src/lib/thai-loanwords";
import { tokenizeWords } from "../src/lib/tts-timing";

let passed = 0;
const check = (name: string, run: () => void) => { run(); passed += 1; console.log(`  ok  ${name}`); };

const card = (text: string, startMs: number, endMs: number): V2Caption => ({ text, startMs, endMs, tag: "body" });
type Word = { word: string; startMs: number; endMs: number };
const at = (captions: V2Caption[], index: number, timeMs: number, words: Word[] | null = null) =>
  splitCaptionAt(captions, index, timeMs, words, loanwordSpans(captions[index]?.text ?? ""));
const halves = (split: ReturnType<typeof at>, index = 0) => {
  assert.ok(split.captions, `no cut: ${split.reason}`);
  return [split.captions[index], split.captions[index + 1]] as const;
};

const TEXT = "วันนี้เราไปตลาดกันแต่เช้า";
const tokens = tokenizeWords(TEXT);
assert.ok(tokens.length >= 5, "the sample has words to cut between");

console.log("the time");
check("the cut is where the red line stands, and nothing is lost between the halves", () => {
  const before = [card("ก่อนหน้านี้", 0, 1_000), card(TEXT, 1_000, 5_000), card("หลังจากนี้", 5_000, 6_000)];
  const split = at(before, 1, 3_210);
  const [left, right] = halves(split, 1);
  assert.deepEqual([left.startMs, left.endMs, right.startMs, right.endMs], [1_000, 3_210, 3_210, 5_000]);
  assert.equal(left.text + right.text, TEXT);
  assert.equal(split.captions!.length, 4);
  assert.equal(split.captions![0], before[0]);
  assert.equal(split.captions![3], before[2]);
  assert.equal(before[1].text, TEXT, "what was given stays as it was");
});
check("both halves keep the shortest length: the cut moves away from an edge", () => {
  for (const [timeMs, cut] of [[1_000, 1_300], [1_010, 1_300], [1_299, 1_300], [1_301, 1_301], [4_699, 4_699], [4_701, 4_700], [4_999, 4_700]]) {
    const [left, right] = halves(at([card(TEXT, 1_000, 5_000)], 0, timeMs));
    assert.equal(left.endMs, cut, `line at ${timeMs}`);
    assert.equal(right.startMs, cut);
  }
});
check("a card of 600 ms can be cut, exactly in the middle", () => {
  const [left, right] = halves(at([card(TEXT, 0, 600)], 0, 500));
  assert.deepEqual([left.endMs, right.startMs], [300, 300]);
});
check("times are whole milliseconds", () => {
  assert.equal(halves(at([card(TEXT, 1_000, 5_000)], 0, 2_345.678))[0].endMs, 2_346);
});

console.log("the text");
check("without word times the letters tell which word is said at the line", () => {
  const places = new Set<number>();
  for (let timeMs = 0; timeMs < 4_000; timeMs += 100) {
    const [left] = halves(at([card(TEXT, 0, 4_000)], 0, timeMs));
    assert.ok(tokens.some(({ startChar }) => startChar === left.text.length), `"${left.text}" ends inside a word`);
    places.add(left.text.length);
  }
  assert.ok(places.size >= 4, "another line gives another cut");
  assert.deepEqual([...places], [...places].sort((one, other) => one - other), "later line, later cut");
});
check("with word times the word said closest to the line decides, however long its letters are", () => {
  // "วันนี้" is drawn out over three of the four seconds.
  const said = ["วันนี้", ...tokens.filter(({ startChar }) => startChar >= "วันนี้".length).map(({ word }) => word)];
  const words = said.map((word, place) => place === 0 ? { word, startMs: 0, endMs: 3_000 }
    : { word, startMs: 3_000 + (place - 1) * 1_000 / (said.length - 1), endMs: 3_000 + place * 1_000 / (said.length - 1) });
  const [left] = halves(at([card(TEXT, 0, 4_000)], 0, 2_000, words));
  assert.equal(left.text, "วันนี้");
  assert.equal(left.endMs, 2_000, "the time stays at the line all the same");
  assert.notEqual(halves(at([card(TEXT, 0, 4_000)], 0, 2_000))[0].text, "วันนี้", "the letters alone would cut later");
});
check("words of a card that says something else by now are not asked", () => {
  const words = tokens.map((_, place) => ({ word: "อื่น", startMs: place * 100, endMs: place * 100 + 100 }));
  assert.deepEqual(at([card(TEXT, 0, 4_000)], 0, 2_000, words), at([card(TEXT, 0, 4_000)], 0, 2_000));
});
check("never inside a borrowed word", () => {
  const text = "ส่งคอมเมนต์ในแพลตฟอร์มนี้";
  for (const { start, end } of loanwordSpans(text)) assert.ok(end > start);
  assert.ok(loanwordSpans(text).length >= 2);
  for (let timeMs = 0; timeMs < 5_000; timeMs += 50) {
    const [left] = halves(at([card(text, 0, 5_000)], 0, timeMs));
    const place = left.text.length;
    assert.ok(!loanwordSpans(text).some(({ start, end }) => place > start && place < end), `"${left.text}"`);
  }
});
check("a name with a space in it that was given as one word is not cut at the space", () => {
  const text = "Hero Studio ทำคลิป";
  const split = splitCaptionAt([card(text, 0, 3_000)], 0, 400, null, [{ start: 0, end: 11 }]);
  assert.equal(split.captions?.[0].text, "Hero Studio");
});
check("a mark or a space alone is no half", () => {
  assert.equal(at([card("สวัสดี !", 0, 2_000)], 0, 1_900).reason, "one-word");
});

console.log("off limits");
check("the red line is not on this card", () => {
  const cards = [card(TEXT, 1_000, 3_000), card(TEXT, 3_000, 5_000)];
  assert.equal(at(cards, 0, 999).reason, "off-card");
  assert.equal(at(cards, 0, 3_000).reason, "off-card", "that is the next card");
  assert.equal(at(cards, 1, 3_000).reason, undefined);
  assert.equal(at(cards, 7, 1_500).reason, "off-card");
});
check("shorter than two halves", () => {
  assert.equal(at([card(TEXT, 0, 599)], 0, 300).reason, "short");
});
check("one word, or none", () => {
  assert.equal(at([card("ตลาด", 0, 2_000)], 0, 1_000).reason, "one-word");
  assert.equal(at([card("คอมเมนต์", 0, 2_000)], 0, 1_000).reason, "one-word");
  assert.equal(at([card("  ", 0, 2_000)], 0, 1_000).reason, "one-word");
});

console.log(`verify-caption-split-at: PASS (${passed} checks)`);
