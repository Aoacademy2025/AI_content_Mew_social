import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tokenizeWords, cardCutBoundaries, splitCaptionCards } from "../src/lib/tts-timing";
import { bindsCaptionPair, groupTimedCaptionWords, type CaptionTimedWord } from "../src/lib/word-caption-groups";
import { captionHolds, readValues } from "../src/lib/caption-holds";
import { baseGraphemeCount, maxCardCharsFor } from "../src/lib/card-line-budget";
import { buildKeywordPopups } from "../src/lib/keyword-popups";
import { fixtures as pilot } from "./style-pilot";

// Cached task-3 Gemini/MLX input, unchanged. Persist clocks so this regression
// remains runnable without sibling worktrees, audio, providers or credentials.
const cached = [
{"script":"เริ่มที่ตลาดเช้า เดินเลียบคลองไปจนถึงสะพาน ข้ามไปอีกฝั่งก็ถึงสวนแล้ว","mode":3,"size":62,"words":[{"word":"เริ่ม","startMs":0,"endMs":520,"startChar":0,"endChar":5},{"word":"ที่","startMs":520,"endMs":680,"startChar":5,"endChar":8},{"word":"ตลาด","startMs":680,"endMs":1080,"startChar":8,"endChar":12},{"word":"เช้า","startMs":1080,"endMs":1740,"startChar":12,"endChar":16},{"word":"เดิน","startMs":1740,"endMs":2400,"startChar":17,"endChar":21},{"word":"เลียบคลอง","startMs":2400,"endMs":3120,"startChar":21,"endChar":30},{"word":"ไป","startMs":3120,"endMs":3340,"startChar":30,"endChar":32},{"word":"จนถึง","startMs":3340,"endMs":3780,"startChar":32,"endChar":37},{"word":"สะพาน","startMs":3780,"endMs":4480,"startChar":37,"endChar":42},{"word":"ข้าม","startMs":5160,"endMs":5400,"startChar":43,"endChar":47},{"word":"ไป","startMs":5400,"endMs":5560,"startChar":47,"endChar":49},{"word":"อีก","startMs":5560,"endMs":5780,"startChar":49,"endChar":52},{"word":"ฝั่ง","startMs":5780,"endMs":6120,"startChar":52,"endChar":56},{"word":"ก็","startMs":6120,"endMs":6400,"startChar":56,"endChar":58},{"word":"ถึง","startMs":6400,"endMs":6620,"startChar":58,"endChar":61},{"word":"สวน","startMs":6620,"endMs":6980,"startChar":61,"endChar":64},{"word":"แล้ว","startMs":6980,"endMs":7480,"startChar":64,"endChar":68}]},
{"script":"เตรียมสามอย่างไว้ก่อนนะ จดรุ่นแอร์ ถ่ายรูปแผ่นกรอง แล้วบอกช่างว่าเริ่มมีอาการตอนไหน","mode":2,"size":64,"words":[{"word":"เตรียม","startMs":0,"endMs":560,"startChar":0,"endChar":6},{"word":"สาม","startMs":560,"endMs":740,"startChar":6,"endChar":9},{"word":"อย่าง","startMs":740,"endMs":1080,"startChar":9,"endChar":14},{"word":"ไว้","startMs":1080,"endMs":1280,"startChar":14,"endChar":17},{"word":"ก่อน","startMs":1280,"endMs":1540,"startChar":17,"endChar":21},{"word":"นะ","startMs":1540,"endMs":1720,"startChar":21,"endChar":23},{"word":"จด","startMs":2160,"endMs":2480,"startChar":24,"endChar":26},{"word":"รุ่น","startMs":2480,"endMs":2820,"startChar":26,"endChar":30},{"word":"แอร์","startMs":2820,"endMs":3680,"startChar":30,"endChar":34},{"word":"ถ่าย","startMs":3720,"endMs":4020,"startChar":35,"endChar":39},{"word":"รูป","startMs":4020,"endMs":4260,"startChar":39,"endChar":42},{"word":"แผ่น","startMs":4260,"endMs":4520,"startChar":42,"endChar":46},{"word":"กรอง","startMs":4520,"endMs":5000,"startChar":46,"endChar":50},{"word":"แล้ว","startMs":5400,"endMs":5700,"startChar":51,"endChar":55},{"word":"บอก","startMs":5700,"endMs":5880,"startChar":55,"endChar":58},{"word":"ช่าง","startMs":5880,"endMs":6140,"startChar":58,"endChar":62},{"word":"ว่า","startMs":6140,"endMs":6520,"startChar":62,"endChar":65},{"word":"เริ่ม","startMs":6520,"endMs":6960,"startChar":65,"endChar":70},{"word":"มี","startMs":6960,"endMs":7060,"startChar":70,"endChar":72},{"word":"อาการ","startMs":7060,"endMs":7400,"startChar":72,"endChar":77},{"word":"ตอน","startMs":7400,"endMs":7640,"startChar":77,"endChar":80},{"word":"ไหน","startMs":7640,"endMs":7900,"startChar":80,"endChar":83}]},
{"script":"เดินเข้าตลาดก็ได้กลิ่นกะทิ ร้านนี้เทแป้งลงเบ้า รอให้ขอบกรอบ แล้วค่อยแคะขนมครกใส่กล่อง","mode":3,"size":62,"words":[{"word":"เดิน","startMs":240,"endMs":640,"startChar":0,"endChar":4},{"word":"เข้า","startMs":640,"endMs":920,"startChar":4,"endChar":8},{"word":"ตลาด","startMs":920,"endMs":1540,"startChar":8,"endChar":12},{"word":"ก็ได้","startMs":1540,"endMs":1980,"startChar":12,"endChar":17},{"word":"กลิ่น","startMs":1980,"endMs":2240,"startChar":17,"endChar":22},{"word":"กะทิ","startMs":2240,"endMs":2780,"startChar":22,"endChar":26},{"word":"ร้าน","startMs":3400,"endMs":3800,"startChar":27,"endChar":31},{"word":"นี้","startMs":3800,"endMs":4160,"startChar":31,"endChar":34},{"word":"เท","startMs":4160,"endMs":4560,"startChar":34,"endChar":36},{"word":"แป้ง","startMs":4560,"endMs":5000,"startChar":36,"endChar":40},{"word":"ลง","startMs":5000,"endMs":5200,"startChar":40,"endChar":42},{"word":"เบ้า","startMs":5200,"endMs":5740,"startChar":42,"endChar":46},{"word":"รอ","startMs":5900,"endMs":6360,"startChar":47,"endChar":49},{"word":"ให้","startMs":6360,"endMs":6600,"startChar":49,"endChar":52},{"word":"ขอบ","startMs":6600,"endMs":6880,"startChar":52,"endChar":55},{"word":"กรอบ","startMs":6880,"endMs":7420,"startChar":55,"endChar":59},{"word":"แล้ว","startMs":7760,"endMs":8060,"startChar":60,"endChar":64},{"word":"ค่อย","startMs":8060,"endMs":8300,"startChar":64,"endChar":68},{"word":"แคะ","startMs":8300,"endMs":8680,"startChar":68,"endChar":71},{"word":"ขนมครก","startMs":8680,"endMs":9380,"startChar":71,"endChar":77},{"word":"ใส่","startMs":9380,"endMs":9780,"startChar":77,"endChar":80},{"word":"กล่อง","startMs":9780,"endMs":10100,"startChar":80,"endChar":85}]},
{"script":"ลองจัดหน้าร้านให้ลูกค้าเลือกง่ายขึ้น วางสินค้าขายดีไว้ข้างบน แล้วแยกหมวดให้หาเจอในหน้าเดียว","mode":3,"size":64,"words":[{"word":"ลอง","startMs":240,"endMs":520,"startChar":0,"endChar":3},{"word":"จัด","startMs":520,"endMs":820,"startChar":3,"endChar":6},{"word":"หน้า","startMs":820,"endMs":1080,"startChar":6,"endChar":10},{"word":"ร้าน","startMs":1080,"endMs":1360,"startChar":10,"endChar":14},{"word":"ให้","startMs":1360,"endMs":1560,"startChar":14,"endChar":17},{"word":"ลูกค้า","startMs":1560,"endMs":1960,"startChar":17,"endChar":23},{"word":"เลือก","startMs":1960,"endMs":2140,"startChar":23,"endChar":28},{"word":"ง่าย","startMs":2140,"endMs":2380,"startChar":28,"endChar":32},{"word":"ขึ้น","startMs":2380,"endMs":2760,"startChar":32,"endChar":36},{"word":"วาง","startMs":3220,"endMs":3460,"startChar":37,"endChar":40},{"word":"สินค้า","startMs":3460,"endMs":3980,"startChar":40,"endChar":46},{"word":"ขาย","startMs":3980,"endMs":4200,"startChar":46,"endChar":49},{"word":"ดี","startMs":4200,"endMs":4360,"startChar":49,"endChar":51},{"word":"ไว้","startMs":4360,"endMs":4580,"startChar":51,"endChar":54},{"word":"ข้าง","startMs":4580,"endMs":4720,"startChar":54,"endChar":58},{"word":"บน","startMs":4720,"endMs":5060,"startChar":58,"endChar":60},{"word":"แล้ว","startMs":5480,"endMs":5740,"startChar":61,"endChar":65},{"word":"แยก","startMs":5740,"endMs":5980,"startChar":65,"endChar":68},{"word":"หมวด","startMs":5980,"endMs":6280,"startChar":68,"endChar":72},{"word":"ให้หา","startMs":6280,"endMs":6640,"startChar":72,"endChar":77},{"word":"เจอ","startMs":6640,"endMs":6880,"startChar":77,"endChar":80},{"word":"ใน","startMs":6880,"endMs":7060,"startChar":80,"endChar":82},{"word":"หน้า","startMs":7060,"endMs":7260,"startChar":82,"endChar":86},{"word":"เดียว","startMs":7260,"endMs":7560,"startChar":86,"endChar":91}]},
{"script":"เมืองเปิดทางเดินเลียบคลองแล้ว ช่วงแรกเริ่มที่สะพาน คนเดินเท้าไปถึงหน้าสถานีได้เลย","mode":2,"size":68,"words":[{"word":"เมือง","startMs":0,"endMs":500,"startChar":0,"endChar":5},{"word":"เปิด","startMs":500,"endMs":800,"startChar":5,"endChar":9},{"word":"ทาง","startMs":800,"endMs":1080,"startChar":9,"endChar":12},{"word":"เดิน","startMs":1080,"endMs":1360,"startChar":12,"endChar":16},{"word":"เลียบคลอง","startMs":1360,"endMs":1940,"startChar":16,"endChar":25},{"word":"แล้ว","startMs":1940,"endMs":2400,"startChar":25,"endChar":29},{"word":"ช่วง","startMs":2700,"endMs":3080,"startChar":30,"endChar":34},{"word":"แรก","startMs":3080,"endMs":3480,"startChar":34,"endChar":37},{"word":"เริ่ม","startMs":3480,"endMs":3840,"startChar":37,"endChar":42},{"word":"ที่","startMs":3840,"endMs":3960,"startChar":42,"endChar":45},{"word":"สะพาน","startMs":3960,"endMs":4500,"startChar":45,"endChar":50},{"word":"คน","startMs":4980,"endMs":5180,"startChar":51,"endChar":53},{"word":"เดิน","startMs":5180,"endMs":5440,"startChar":53,"endChar":57},{"word":"เท้า","startMs":5440,"endMs":5780,"startChar":57,"endChar":61},{"word":"ไป","startMs":5780,"endMs":5880,"startChar":61,"endChar":63},{"word":"ถึง","startMs":5880,"endMs":6100,"startChar":63,"endChar":66},{"word":"หน้า","startMs":6100,"endMs":6320,"startChar":66,"endChar":70},{"word":"สถานี","startMs":6320,"endMs":6710,"startChar":70,"endChar":75},{"word":"ได้","startMs":6760,"endMs":6980,"startChar":75,"endChar":78},{"word":"เลย","startMs":6980,"endMs":7140,"startChar":78,"endChar":81}]},
{"script":"ก่อนออกจากบ้าน เช็กสามอย่าง ดูว่าฝนจะตกไหม เช็กรอบรถ แล้วหยิบร่มติดมือไปด้วย","mode":2,"size":66,"words":[{"word":"ก่อน","startMs":0,"endMs":480,"startChar":0,"endChar":4},{"word":"ออก","startMs":480,"endMs":720,"startChar":4,"endChar":7},{"word":"จาก","startMs":720,"endMs":900,"startChar":7,"endChar":10},{"word":"บ้าน","startMs":900,"endMs":1420,"startChar":10,"endChar":14},{"word":"เช็ก","startMs":1420,"endMs":1920,"startChar":15,"endChar":19},{"word":"สาม","startMs":1920,"endMs":2120,"startChar":19,"endChar":22},{"word":"อย่าง","startMs":2300,"endMs":2720,"startChar":22,"endChar":27},{"word":"ดู","startMs":3140,"endMs":3440,"startChar":28,"endChar":30},{"word":"ว่า","startMs":3440,"endMs":3660,"startChar":30,"endChar":33},{"word":"ฝน","startMs":3660,"endMs":3860,"startChar":33,"endChar":35},{"word":"จะ","startMs":3860,"endMs":4060,"startChar":35,"endChar":37},{"word":"ตก","startMs":4060,"endMs":4260,"startChar":37,"endChar":39},{"word":"ไหม","startMs":4260,"endMs":4680,"startChar":39,"endChar":42},{"word":"เช็","startMs":5220,"endMs":5500,"startChar":43,"endChar":46},{"word":"กรอบ","startMs":5500,"endMs":5900,"startChar":46,"endChar":50},{"word":"รถ","startMs":5900,"endMs":6200,"startChar":50,"endChar":52},{"word":"แล้ว","startMs":6640,"endMs":6940,"startChar":53,"endChar":57},{"word":"หยิบ","startMs":6940,"endMs":7200,"startChar":57,"endChar":61},{"word":"ร่ม","startMs":7200,"endMs":7520,"startChar":61,"endChar":64},{"word":"ติดมือ","startMs":7520,"endMs":8020,"startChar":64,"endChar":70},{"word":"ไป","startMs":8020,"endMs":8120,"startChar":70,"endChar":72},{"word":"ด้วย","startMs":8120,"endMs":8540,"startChar":72,"endChar":76}]}
];
const actualDir = process.argv.find(a => a.startsWith("--actual-dir="))?.slice(13);
const candidates = actualDir ? cached.map((_, i) => {
  const d = JSON.parse(readFileSync(join(actualDir, `${i + 1}.json`), "utf8"));
  return { script: d.script as string, words: d.captionWords as CaptionTimedWord[],
    mode: Number(d.defaults.subtitle.cardLen), size: d.defaults.subtitle.fontSize as number };
}) : cached;
const timed = (text: string) => tokenizeWords(text).map((w, i) => ({...w, startMs: 100 + i * 307, endMs: 350 + i * 307}));
function checked(text: string, words: readonly CaptionTimedWord[], n: number, size = 80) {
  const before = JSON.stringify(words);
  const cards = groupTimedCaptionWords(words, n, text, size);
  assert.equal(JSON.stringify(words), before, "input words/clocks are immutable");
  assert.equal(cards.map(c => c.text).join("").replace(/\s/gu, ""), text.replace(/\s/gu, ""));
  let cursor = 0;
  for (const [i, card] of cards.entries()) {
    assert.ok(baseGraphemeCount(card.text) <= maxCardCharsFor(size), `over budget: ${card.text}`);
    assert.equal(card.startMs, words[cursor].startMs, "each original word belongs to exactly one consecutive group");
    const end = words.findIndex((w, index) => index >= cursor && w.endMs === card.endMs);
    assert.ok(end >= cursor);
    for (const word of words.slice(cursor, end + 1)) assert.ok(card.text.includes(text.slice(word.startChar, word.endChar)));
    cursor = end + 1;
    assert.ok(card.endMs > card.startMs);
    if (i) assert.ok(cards[i - 1].endMs <= card.startMs);
  }
  assert.equal(cursor, words.length);
  return cards.map(c => c.text);
}
const required = [[], ["สามอย่าง", "ถ่ายรูป", "แผ่นกรอง"], [], ["หน้าร้าน", "ขายดี", "ข้างบน"], ["คนเดินเท้า"], ["สามอย่าง", "เช็กรอบ"]];
test("a short Thai lead can share a card with a complete adjacent phrase, never across a pause", () => {
  const text = "ของดี สุดคุ้ม ลดแรง ซื้อเลย";
  const words = ["ของดี", "สุด", "คุ้ม", "ลด", "แรง", "ซื้อ", "เลย"].map((word, i) => {
    const startChar = text.indexOf(word);
    return { word, startChar, endChar: startChar + word.length, startMs: i * 400, endMs: (i + 1) * 400 };
  });
  assert.deepEqual(checked(text, words, 2), ["ของดี", "สุดคุ้ม", "ลดแรง", "ซื้อเลย"]);
  assert.deepEqual(checked(text, words, 3), ["ของดี สุดคุ้ม", "ลดแรง", "ซื้อเลย"]);
  const paused = words.map((w, i) => i ? w : { ...w, endMs: 200 });
  assert.deepEqual(checked(text, paused, 3), ["ของดี", "สุดคุ้ม", "ลดแรง", "ซื้อเลย"]);
});
for (const [i, d] of candidates.entries()) {
  for (const source of ["supplied", "tokenized"] as const) test(`candidate ${i + 1}, ${source}: phrase boundaries, source and clock`, () => {
    const words = source === "supplied" ? d.words : timed(d.script);
    for (const mode of [1,2,3,4]) checked(d.script, words, mode, d.size);
    const cards = checked(d.script, words, d.mode, d.size);
    console.log(`${i + 1} ${source} mode ${d.mode}: ${cards.join(" | ")}`);
    for (const phrase of required[i]) assert.ok(cards.some(c => c.includes(phrase)), `split ${phrase}: ${cards.join("|")}`);
    assert.ok(cards.every(c => !/^(?:แล้ว|นะ|ไหน|ไหม|ด้วย)$/u.test(c)), `orphan ending: ${cards.join("|")}`);
    // Every space in these six scripts separates complete narrated clauses.
    assert.ok(cards.every(c => !c.includes(" ")), `disjoint clauses: ${cards.join("|")}`);
  });
}
for (const [text, phrase] of [
  [pilot[5].script, "ทีละนิด"], [pilot[10].script, "ลดลง"], [pilot[11].script, "บันทึกลงเครื่อง"],
  ["ลองถ่ายรูปแผ่นกรอง", "ถ่ายรูป"], ["ลองถ่ายรูปแผ่นกรอง", "แผ่นกรอง"],
  ["จัดหน้าร้าน", "หน้าร้าน"], ["สินค้าขายดี", "ขายดี"], ["วางข้างบน", "ข้างบน"],
  ["คนเดินเท้าไปสวน", "คนเดินเท้า"], ["เช็กรอบรถ", "เช็กรอบ"],
]) test(`direct modes 1–4: ${text}`, () => {
  for (const n of [1,2,3,4]) {
    const cards = checked(text, timed(text), n);
    console.log(`mode ${n}: ${cards.join(" | ")}`);
    assert.ok(cards.some(c => c.includes(phrase)), `${n}: split ${phrase}`);
    if (text === pilot[11].script) assert.ok(cards.every(c => !c.includes(" ")), "alternatives split at authored space");
  }
  const start = text.indexOf(phrase), end = start + phrase.length;
  assert.ok(!cardCutBoundaries(text).some(b => b > start && b < end), `sentence boundary splits ${phrase}`);
});
test("negative controls, punctuation, narrow budgets and all 50 previous scripts", () => {
  for (const text of ["ขอบกรอบรถ", "เช็ กรอบรถ", "ถ่าย รูป", "แผ่น กรอง", "หน้า ร้าน", "ขาย ดี", "ข้าง บน", "คน เดิน เท้า", "ที ละนิด", "ลด ลง", "บันทึก ลงเครื่อง", "เช็กรอบรถ? แล้วกลับ!", "ไม่ลดลง 20%", "ลดลง 20% ไหม?", ...pilot.map(f => f.script)]) {
    for (const n of [1,2,3,4]) for (const size of [62,80,120]) checked(text, timed(text), n, size);
  }
  assert.deepEqual(groupTimedCaptionWords([], 2, ""), []);
  assert.deepEqual(checked("alpha beta gamma delta", timed("alpha beta gamma delta"), 2), ["alpha beta", "gamma delta"]);
  assert.deepEqual(checked("ขอบกรอบรถ", timed("ขอบกรอบรถ"), 1), ["ขอบ", "กรอบ", "รถ"]);
  for (const text of ["ถ่าย รูป", "แผ่น กรอง", "หน้า ร้าน", "ขาย ดี", "ข้าง บน"]) {
    assert.equal(checked(text, timed(text), 1).length, 2, `authored space is not a compound: ${text}`);
  }
  // Existing natural binding of spaced ลง remains allowed; lexical boundaries
  // themselves must still retain the author's explicit separator.
  assert.ok(cardCutBoundaries("ลด ลง").includes(2));
});

test("Thai word-count and sentence cards preserve dates, compounds and quantities with original clocks", () => {
  for (const [text, phrase] of [
    ["ยอดเข้าวันนี้ 1470 บาท ลูกค้าให้ 5 ดาว", "วันนี้"],
    ["ยอดเข้าวันนี้ 1470 บาท ลูกค้าให้ 5 ดาว", "1470 บาท"],
    ["ยอดเข้าวันนี้ 1470 บาท ลูกค้าให้ 5 ดาว", "5 ดาว"],
    ["ห้าทุ่มแล้วพรุ่งนี้จะโพสต์อะไรดี", "พรุ่งนี้"],
    ["ขอชิมสูตรต้นตำรับทุกวันได้ไหม", "สูตรต้นตำรับ"],
    ["ขอชิมสูตรต้นตำรับทุกวันได้ไหม", "ทุกวัน"],
    ["ตอบใน 3 วิ", "3 วิ"],
    ["ส่วนลด ๕๙๐ บาท", "๕๙๐ บาท"],
    ["จ่าย 1,250.50 บาท", "1,250.50 บาท"],
  ]) {
    const start = text.indexOf(phrase);
    assert.ok(start >= 0);
    assert.ok(!cardCutBoundaries(text).some(b => b > start && b < start + phrase.length), phrase);
    for (const n of [1, 2, 3, 4]) {
      const cards = checked(text, timed(text), n);
      assert.ok(cards.some(c => c.includes(phrase)), `${n}: split ${phrase}: ${cards.join("|")}`);
    }
  }
  assert.ok(cardCutBoundaries("วัน นี้").includes(3), "retain deliberate spacing");
});

test("supplied legacy token shapes and neighboring tokens do not need guessed timestamps", () => {
  for (const parts of [["เช็", "กรอบ", "รถ"], ["ที", "ละ", "นิด"], ["ลด", "ลง"], ["บันทึก", "ลง", "เครื่อง"], ["ซิ", "งก์"]]) {
    const text = parts.join("");
    let cursor = 0;
    const words = parts.map((word, i) => {
      const startChar = cursor; cursor += word.length;
      return Object.freeze({word, startChar, endChar: cursor, startMs: 100 + i * 401, endMs: 350 + i * 401});
    });
    for (const n of [1,2,3,4]) {
      const cards = checked(text, words, n);
      const phrase = parts[0] === "เช็" ? "เช็กรอบ" : text;
      assert.ok(cards.some(c => c.includes(phrase)));
      for (const size of [160,240]) checked(text, words, n, size);
    }
  }
  for (const [left, right] of [["เช็", "กรอบรูป"], ["ขอบ", "กรอบ"], ["คน", "เดินทาง"], ["ที", "ละเมิด"], ["บันทึก", "ลงชื่อ"], ["ถ่าย", "รูปแบบ"], ["แผ่น", "กรองแสง"], ["หน้า", "ร้านค้า"], ["ขาย", "ดีไซน์"], ["ข้าง", "บนบาน"], ["ลด", "ลงทะเบียน"]]) {
    assert.equal(bindsCaptionPair(left + right, left.length, left, right), false, `${left}|${right} is not the observed whole-token pair`);
  }
  assert.ok(!tokenizeWords("เช็กรอบรถ").some(w => w.word === "เช็"));
  assert.ok(tokenizeWords("เช็ กรอบรถ").some(w => w.word === "เช็"));
  assert.deepEqual(checked("ไปมาเดินกลับ", timed("ไปมาเดินกลับ"), 1), ["ไป", "มา", "เดิน", "กลับ"]);
});

// Additional real narrated task-4 inputs; display clocks remain authoritative.
const pilotCached = [
{"id":18,"script":"ช่องแรกเก็บใบเสร็จ ช่องถัดไปเก็บสัญญา","words":[{"word":"ช่อง","startMs":240,"endMs":520,"startChar":0,"endChar":4},{"word":"แรก","startMs":520,"endMs":1000,"startChar":4,"endChar":7},{"word":"เก็บ","startMs":1000,"endMs":1380,"startChar":7,"endChar":11},{"word":"ใบ","startMs":1380,"endMs":1560,"startChar":11,"endChar":13},{"word":"เสร็จ","startMs":1560,"endMs":2000,"startChar":13,"endChar":18},{"word":"ช่อง","startMs":2500,"endMs":2760,"startChar":19,"endChar":23},{"word":"ถัด","startMs":2760,"endMs":3020,"startChar":23,"endChar":26},{"word":"ไป","startMs":3020,"endMs":3240,"startChar":26,"endChar":28},{"word":"เก็บ","startMs":3240,"endMs":3760,"startChar":28,"endChar":32},{"word":"สัญญา","startMs":3760,"endMs":4280,"startChar":32,"endChar":37}]},
{"id":20,"script":"หน้าปกใช้กระดาษด้าน ส่วนเนื้อในใช้กระดาษบาง","words":[{"word":"หน้า","startMs":0,"endMs":580,"startChar":0,"endChar":4},{"word":"ปก","startMs":580,"endMs":800,"startChar":4,"endChar":6},{"word":"ใช้","startMs":800,"endMs":1220,"startChar":6,"endChar":9},{"word":"กระดาษ","startMs":1220,"endMs":1640,"startChar":9,"endChar":15},{"word":"ด้าน","startMs":1640,"endMs":2140,"startChar":15,"endChar":19},{"word":"ส่วน","startMs":2320,"endMs":2780,"startChar":20,"endChar":24},{"word":"เนื้อ","startMs":2780,"endMs":3020,"startChar":24,"endChar":29},{"word":"ใน","startMs":3020,"endMs":3340,"startChar":29,"endChar":31},{"word":"ใช้","startMs":3340,"endMs":3700,"startChar":31,"endChar":34},{"word":"กระดาษ","startMs":3700,"endMs":4140,"startChar":34,"endChar":40},{"word":"บาง","startMs":4140,"endMs":4540,"startChar":40,"endChar":43}]},
{"id":45,"script":"ห้องสมุดเปิดพื้นที่อ่านหนังสือสำหรับผู้ที่ต้องการใช้สมาธิ","words":[{"word":"ห้อง","startMs":224,"endMs":512,"startChar":0,"endChar":4},{"word":"สมุด","startMs":512,"endMs":948,"startChar":4,"endChar":8},{"word":"เปิด","startMs":948,"endMs":1253,"startChar":8,"endChar":12},{"word":"พื้นที่","startMs":1253,"endMs":1786,"startChar":12,"endChar":19},{"word":"อ่าน","startMs":1786,"endMs":2091,"startChar":19,"endChar":23},{"word":"หนังสือ","startMs":2091,"endMs":2625,"startChar":23,"endChar":30},{"word":"สำหรับ","startMs":2625,"endMs":3082,"startChar":30,"endChar":36},{"word":"ผู้","startMs":3082,"endMs":3311,"startChar":36,"endChar":39},{"word":"ที่","startMs":3311,"endMs":3539,"startChar":39,"endChar":42},{"word":"ต้องการ","startMs":3539,"endMs":4073,"startChar":42,"endChar":49},{"word":"ใช้","startMs":4073,"endMs":4301,"startChar":49,"endChar":52},{"word":"สมาธิ","startMs":4301,"endMs":4931,"startChar":52,"endChar":57}]},
];
const pilotDir = process.argv.find(a => a.startsWith("--pilot-dir="))?.slice(12);
for (const cached of pilotCached) {
  const d = pilotDir ? (() => {
    const json = JSON.parse(readFileSync(join(pilotDir, `${cached.id}.json`), "utf8"));
    return { id: cached.id, script: json.fixture.script as string, words: json.words as CaptionTimedWord[] };
  })() : cached;
  for (const source of ["supplied", "tokenized"] as const) test(`pilot ${d.id}, ${source}: direct modes 1–4`, () => {
    const words = source === "supplied" ? d.words : timed(d.script);
    for (const n of [1,2,3,4]) for (const size of [65,80,120]) {
      const cards = checked(d.script, words, n, size);
      if (size === 80) console.log(`pilot ${d.id} ${source} mode ${n}: ${cards.join(" | ")}`);
      for (const phrase of d.id === 18 ? ["ใบเสร็จ"] : d.id === 20 ? ["เนื้อใน", "กระดาษด้าน"] : []) {
        assert.ok(cards.some(c => c.includes(phrase)), `${n}@${size}: split ${phrase}: ${cards.join("|")}`);
      }
      if (d.id === 45 && n >= 3 && size === 65) {
        const popups = buildKeywordPopups(groupTimedCaptionWords(words,n,d.script,size), {
          fps:30,durationInFrames:600,subtitleSize:size,primaryColor:"#fff",accentColor:"#fff",subtitlePosition:70,subtitleFontWeight:700,
        });
        assert.ok(popups.some(p => p.text === "ใช้สมาธิ"));
        assert.ok(popups.every(p => p.size! >= 58), JSON.stringify(popups));
      }
      if (d.id === 45 && n === 4) assert.ok(cards.some(c => c.endsWith("อ่านหนังสือ")), `keep the following purpose clause separate: ${cards.join("|")}`);
    }
  });
}
test("new lexical repairs retain explicit spaces and neighboring whole tokens", () => {
  for (const [text, forbidden] of [["ผัดเนื้อในหม้อ", "เนื้อใน"], ["เนื้อในประเทศ", "เนื้อใน"], ["เก็บกระดาษด้านหน้า", "กระดาษด้าน"], ["กระดาษด้านหลัง", "กระดาษด้าน"]]) {
    assert.ok(checked(text,timed(text),1).every(c => !c.includes(forbidden)), `false compound in ${text}`);
  }
  for (const [left,right] of [["ใบ", "เสร็จสิ้น"], ["เนื้อ", "ในประเทศ"], ["กระดาษ", "ด้านหน้า"]]) {
    assert.equal(bindsCaptionPair(left + right, left.length, left, right), false);
  }
  for (const text of ["ใบ เสร็จ", "เนื้อ ใน", "กระดาษ ด้าน"]) {
    assert.ok(cardCutBoundaries(text).includes(text.indexOf(" ")));
  }
  const text = "อ่านเรื่องราวสำหรับผู้ที่สนใจ";
  assert.ok(checked(text,timed(text),4).some(c => c === "อ่านเรื่องราว"));
});

test("relative clauses keep a legitimate verb-object tail readable in modes 3/4", () => {
  for (const text of ["ห้องสมุดเปิดพื้นที่อ่านหนังสือสำหรับผู้ที่ต้องการใช้สมาธิ", "เปิดพื้นที่สำหรับผู้ที่ต้องการใช้คอมพิวเตอร์"]) {
    const words = timed(text);
    for (const n of [3,4]) {
      checked(text, words, n, 65);
      const cards = groupTimedCaptionWords(words,n,text,65);
      assert.ok(cards.some(c => c.text.startsWith("ใช้")), cards.map(c => c.text).join(" | "));
      const popups = buildKeywordPopups(cards, {fps:30,durationInFrames:600,subtitleSize:65,
        primaryColor:"#fff",accentColor:"#fff",subtitlePosition:70,subtitleFontWeight:700});
      assert.ok(popups.every(p => p.size! >= 58), JSON.stringify(popups));
    }
  }
});

const shown = (text: string, mode: number, size = 64) =>
  groupTimedCaptionWords(timed(text), mode, text, size).map(c => c.text);

test("cards end where the writer put a space, never tail plus next head", () => {
  for (const [text, mode] of [
    ["ร้านนี้ขายดีมาก ลูกค้าแน่นทุกวัน อยากลองต้องจองก่อน", 3],
    ["ฝนตกหนักตั้งแต่เช้า รถติดทั้งเมือง เผื่อเวลาด้วยนะ", 3],
    ["เปิดแอปก่อน กดปุ่มสีเขียว แล้วรอสักครู่", 2],
    ["สุนัขตัวนี้ถูกทิ้ง มันรอเจ้าของทุกเย็น จนมีคนรับไปเลี้ยง", 4],
    ["ตื่นเช้า ดื่มน้ำ ยืดเส้น เริ่มวันใหม่", 2],
    ["ใช้ ChatGPT สรุปงาน ประหยัดเวลา 2 ชั่วโมง ต่อวัน", 3],
  ] as const) {
    const thaiPhrases = text.split(/(?<=[ก-๎]) (?=[ก-๙])/u);
    for (const card of shown(text, mode)) {
      assert.ok(thaiPhrases.some(phrase => phrase.includes(card)
        || card.split(" ").every(part => thaiPhrases.includes(part))), `${card} crosses a phrase edge in ${shown(text, mode).join(" | ")}`);
    }
  }
});

test("a number keeps its unit, a word stays whole, no loose word is left over", () => {
  for (const [text, whole] of [
    ["เก็บเงินวันละ 50 บาท ครบสามสิบวันมีเงิน 1,500 บาท", ["50 บาท", "สามสิบวัน", "1,500 บาท"]],
    ["เขาล้มเหลวหลายครั้งแต่ไม่เคยยอมแพ้", ["ล้มเหลว", "หลายครั้ง", "ยอมแพ้"]],
    ["นั่งบีทีเอสไปต่อเอ็มอาร์ทีแล้วเดินอีก 5 นาที", ["บีทีเอส", "เอ็มอาร์ที", "5 นาที"]],
    ["ให้เอไอช่วยตอบคำถามลูกค้าในแชต", ["เอไอ", "คำถาม", "ลูกค้า"]],
    ["ถ้าผ้าเหลือต่ำกว่า 3 มิลเปลี่ยนเลย", ["3 มิล"]],
    ["ปล่อยน้ำเพิ่มเป็น 1,850 ลูกบาศก์เมตรต่อวินาที เริ่มคืนนี้", ["1,850 ลูกบาศก์เมตรต่อวินาที"]],
  ] as const) for (const mode of [2, 3, 4]) {
    const cards = shown(text, mode);
    for (const word of whole) assert.ok(cards.some(card => card.includes(word)), `${word} is split: ${cards.join(" | ")}`);
  }
  for (const card of shown("ลองพักสักครู่ แล้วค่อยกลับมานั่งทำงานต่อ", 3)) assert.ok(tokenizeWords(card).length > 1, card);
});

test("one word per card still gives one word per card", () => {
  assert.deepEqual(shown("ของดี สุดคุ้ม ลดแรง ซื้อเลย", 1), ["ของดี", "สุด", "คุ้ม", "ลด", "แรง", "ซื้อ", "เลย"]);
});

test("a thing, its count, its amount and what is done to it are read on one card", () => {
  for (const [text, whole] of [
    ["ช่างเจอหม้อทองใบแรกใต้ต้นไม้ แล้วก็เจอเศษหม้อดินเผาอีก 12 ชิ้น", ["หม้อทองใบแรก", "เศษหม้อดินเผา", "12 ชิ้น"]],
    ["ล่องเรือแม่น้ำเจ้าพระยา ดูพระอาทิตย์ตก", ["แม่น้ำเจ้าพระยา", "พระอาทิตย์ตก"]],
    ["ขอ อย. ก่อนขาย ไม่งั้นโดนปรับ 50,000 บาท", ["ขอ อย. ก่อนขาย", "50,000 บาท"]],
    ["วิตามินซีไม่ควรเกิน 1,000 มก. ต่อวัน", ["ไม่ควรเกิน 1,000 มก. ต่อวัน"]],
    ["ยอดขาย8,900บาทออเดอร์ใหม่14รายการ", ["8,900บาท", "ออเดอร์"]],
    ["ร้านนี้โบกรถเข้าซอยเอง แล้วร้องเพลงให้ลูกค้าฟัง", ["โบกรถ", "ร้องเพลง"]],
    ["เช็ก 4 อย่างนี้ก่อนโอน ไม่งั้นเสียใจทีหลัง", ["4 อย่างนี้"]],
    ["ส้มตำปูปลาร้า โทร 089-123-4567 ก่อนเที่ยงนะคะ", ["089-123-4567"]],
    ["ซื้อกางเกงยีนส์หนึ่งตัว ใส่ได้สามฤดู", ["กางเกงยีนส์หนึ่งตัว"]],
    ["It handles 2 million tokens in one request.", ["2 million tokens"]],
  ] as const) for (const mode of [2, 3, 4]) {
    const cards = shown(text, mode, 80);
    for (const part of whole) assert.ok(cards.some(card => card.includes(part)), `${mode}: ${part} is split: ${cards.join(" | ")}`);
  }
});

test("two words per card stays two words before a Latin name", () => {
  assert.deepEqual(shown("วันนี้เราจะทดสอบ Video Avatar ช่วงเปิด", 2, 80).slice(-2), ["Video Avatar", "ช่วงเปิด"]);
  assert.deepEqual(shown("และช่วงปิดผ่าน MCP", 2, 80), ["และช่วงปิด", "ผ่าน MCP"]);
  assert.ok(shown("ร้านปิดผ่านแอป Smart Home ได้เลย", 2, 80).includes("ผ่านแอป Smart Home"));
  assert.ok(shown("Google เพิ่งเปิดตัว Gemini Live ภาษาไทย", 3, 80).includes("เพิ่งเปิดตัว Gemini Live"));
});

test("a last word said in a blink shares the card before it", () => {
  const text = "มารี คูรี", words = ["มารี", "คูรี"].map((word, i) => ({
    word, startMs: i * 380, endMs: 380 + i * 420, startChar: text.indexOf(word), endChar: text.indexOf(word) + word.length }));
  assert.deepEqual(groupTimedCaptionWords(words, 2, text, 80), [{ text, startMs: 0, endMs: 800 }]);
});

test("a price with satang is money, and only a time is a time", () => {
  const kinds = (text: string) => readValues(text, new Set([...cardCutBoundaries(text), ...tokenizeWords(text).flatMap(w => [w.startChar, w.endChar])]))
    .map(({ start, end, kind }) => `${kind} ${text.slice(start, end)}`);
  assert.deepEqual(kinds("ค่าส่งแค่ 35.50 บาท"), ["money 35.50 บาท"]);
  assert.deepEqual(kinds("ร้านเปิด 09.00-21.00 น."), ["clock 09.00-21.00 น."]);
  assert.deepEqual(kinds("ร้านเปิด 10.00 ถึง 20.00"), ["clock 10.00 ถึง 20.00"]);
});

test("a long script, and a long run of spaces, are read at once", () => {
  const line = "วันนี้เปิดร้านวันแรก ลูกค้ามาเยอะมาก ขายได้ 1,290 บาทภายในสามชั่วโมง ใครสนใจทักไลน์มาได้เลย ค่าส่งแค่ 35.50 บาท ";
  const took = (work: () => unknown) => { const from = performance.now(); work(); return performance.now() - from; };
  splitCaptionCards(line);
  // Far above what each takes now, far below what it took to search the whole text again for every word.
  const spaces = `ราคา${" ".repeat(6000)}990 บาท`;
  assert.ok(took(() => captionHolds(spaces, [0, 4, 6004, 6007, 6008, spaces.length])) < 1000);
  const script = line.repeat(24).trim(), words = timed(script);
  assert.ok(took(() => groupTimedCaptionWords(words, 3, script, 80)) < 1000, "a script of three minutes");
  assert.ok(took(() => splitCaptionCards(script)) < 1000);
});

for (const [text, mode, size] of [
  ["เราอยากบันทึกลงเครื่อง ได้ไหม?", 3, 80],
  ["ลองเลือกกระดาษด้าน?", 2, 120],
  ["ก่อนออกจากบ้านบันทึกลงเครื่อง...", 3, 80],
  ["ลองเลือกกระดาษด้าน?!", 2, 120],
  ["“ก่อนออกจากบ้านบันทึกลงเครื่อง...”", 3, 80],
] as const) test(`punctuation-inclusive merged budget ${mode}@${size}: ${text}`, () => {
  checked(text, timed(text), mode, size);
});
