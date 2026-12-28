// Verify the word-boundary guarantee: no card source may split a Thai word
// across two cards ("ธุรกิจ" → "ธุ" | "รกิจ", the duckyhero prod clip bug).
// Run: npx tsx scripts/verify-word-boundaries.ts

import {
  splitCaptionCards,
  splitSentenceCards,
  splitScriptForTts,
  snapCardsToWordBoundaries,
  mapCardTextsToRanges,
  enforceCardLineBudget,
  tokenizeWords,
  type ScriptCard,
} from "../src/lib/tts-timing";
import { groupTimedCaptionWords } from "../src/lib/word-caption-groups";
import { withLookText } from "../src/lib/look";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.error(`  FAIL  ${name}${detail ? `\n        ${detail}` : ""}`);
  }
}

// Allowed cut positions = full-text segmenter boundaries (the same definition
// the lib uses; recomputed here independently for the assertion).
function boundarySet(text: string): Set<number> {
  const seg = new Intl.Segmenter("th", { granularity: "word" });
  const out = new Set<number>([0, text.length]);
  for (const tok of seg.segment(text)) out.add(tok.index);
  return out;
}

function edgesOnBoundaries(cards: ScriptCard[], text: string): boolean {
  const ok = boundarySet(text);
  return cards.every((c) => ok.has(c.startChar) && ok.has(c.endChar));
}

function coverage(cards: ScriptCard[], text: string): string {
  return cards.map((c) => text.slice(c.startChar, c.endChar)).join("").replace(/\s+/g, "");
}

// The structure from the duckyhero prod clip (subtitle ended "…โมเดลธุ"):
// one long Thai run, no spaces, with compound words mid-stream.
const PROD_CASE = "หลายคนเข้าใจผิดว่าความนิยมต้องมาก่อนโมเดลธุรกิจที่แข็งแรงแต่ความจริงคือต้องสร้างทั้งสองอย่างพร้อมกันถึงจะรอดในระยะยาว";

// 1) sentence splitter: every edge on a word boundary, at every card width
for (const max of [18, 22, 26, 28, 32, 40]) {
  const cards = snapCardsToWordBoundaries(splitSentenceCards(PROD_CASE, max), PROD_CASE);
  check(`sentence max=${max}: edges on word boundaries`, edgesOnBoundaries(cards, PROD_CASE),
    JSON.stringify(cards.map((c) => PROD_CASE.slice(c.startChar, c.endChar))));
  check(`sentence max=${max}: coverage preserved`, coverage(cards, PROD_CASE) === PROD_CASE.replace(/\s+/g, ""));
  check(`sentence max=${max}: no "ธุ|รกิจ" split`,
    !cards.some((c) => /ธุ$/.test(PROD_CASE.slice(c.startChar, c.endChar))));
}

// 2) splitScriptForTts itself now cuts at full-text boundaries (no-whitespace path)
{
  const chunks = splitScriptForTts(PROD_CASE, 28);
  check("splitScriptForTts: concat invariant holds", chunks.map((c) => c.text).join("") === PROD_CASE);
  const ok = boundarySet(PROD_CASE);
  check("splitScriptForTts: interior cuts on word boundaries",
    chunks.slice(0, -1).every((c) => ok.has(c.endChar)),
    JSON.stringify(chunks.map((c) => c.text)));
}

// 3) LLM cards that cut mid-word get snapped (the viral-path hole)
{
  // simulate an LLM that cut "ธุรกิจ" into "...ธุ" | "รกิจ..."
  const text = "โมเดลธุรกิจที่ดีต้องเลี้ยงตัวเองได้";
  const idx = text.indexOf("ธุ") + 1; // inside ธุรกิจ
  const midword: ScriptCard[] = [
    { startChar: 0, endChar: idx + 1, tag: "hook" },
    { startChar: idx + 1, endChar: text.length },
  ];
  const snapped = snapCardsToWordBoundaries(midword, text);
  check("llm: mid-word edge snapped to boundary", edgesOnBoundaries(snapped, text),
    JSON.stringify(snapped.map((c) => text.slice(c.startChar, c.endChar))));
  check("llm: coverage preserved", coverage(snapped, text) === text.replace(/\s+/g, ""));
  check("llm: tag preserved", snapped[0].tag === "hook");
}

// 4) collapsed card donates its range, text never lost
{
  const text = "สวัสดีครับทุกคน";
  const tiny: ScriptCard[] = [
    { startChar: 0, endChar: 7 },   // สวัสดีค (mid-word ครับ)
    { startChar: 7, endChar: 8 },   // ร — will collapse after snapping
    { startChar: 8, endChar: text.length },
  ];
  const snapped = snapCardsToWordBoundaries(tiny, text);
  check("collapse: coverage preserved", coverage(snapped, text) === text.replace(/\s+/g, ""));
  check("collapse: edges on boundaries", edgesOnBoundaries(snapped, text));
}

// 5) mapCardTextsToRanges output flows through the same guarantee
{
  const text = "เริ่มจากแบ่งเงินเดือนทันทีที่เงินเข้า ออมก่อนใช้เสมอ";
  const pieces = [{ text: "เริ่มจากแบ่งเงินเดือน" }, { text: "ทันทีที่เงินเข้า" }, { text: "ออมก่อนใช้เสมอ" }];
  const cards = mapCardTextsToRanges(text, pieces);
  check("pipeline: llm ranges → snap → still valid",
    cards !== null && edgesOnBoundaries(snapCardsToWordBoundaries(cards, text), text));
}

// 6) whitespace-rich text unaffected (cuts already at spaces/newlines)
{
  const text = "บรรทัดหนึ่ง\nบรรทัดสอง\nบรรทัดสาม";
  const cards = snapCardsToWordBoundaries(splitSentenceCards(text, 12), text);
  check("newline text: unchanged behavior", coverage(cards, text) === text.replace(/\s+/g, ""));
}

// 7) Captions of 1 to 4 words and of a sentence, over some hundred sentences: what stands between { and }
// stays on one caption, and a list number (after ^) opens a caption and never ends one.
{
  const MODES = ["1", "2", "3", "4", "sentence"] as const;
  const captionsOf = (text: string, mode: typeof MODES[number]) => {
    const words = tokenizeWords(text).map((word) => ({ ...word, startMs: word.startChar * 60, endMs: word.endChar * 60 }));
    if (mode !== "sentence") return groupTimedCaptionWords(words, Number(mode), text, 80).map((caption) => caption.text);
    const cards = snapCardsToWordBoundaries(splitSentenceCards(text, 60), text).map(({ startChar, endChar }) =>
      ({ text: text.slice(startChar, endChar).trim(), startMs: startChar * 60, endMs: endChar * 60 }));
    return enforceCardLineBudget(cards, words, text, "sentence", 80).map((caption) => caption.text);
  };
  const list = (value: string) => value.split(",").map((part) => part.trim());
  const words = list(`สต็อก, สต๊อก, คอนเทนต์, ลิปสติก, เซรั่ม, ออเดอร์, อินฟลูเอนเซอร์, แคปชั่น, ครัวซองต์, แบรนด์, เอสเปรสโซ, วิดีโอ, ซอฟต์แวร์,
    ผลกระทบ, เกาะพะงัน, เชียงใหม่, พาวเวอร์แบงก์, สมาร์ตโฟน, คอลลาเจน, เรตินอล, ไนอาซินาไมด์, แพลตฟอร์ม, อัลกอริทึม, มาร์เก็ตติ้ง, โยเกิร์ต,
    โอมากาเสะ, สตรีทอาร์ต, ทีรามิสุ, บาร์เซโลน่า, ดัชมิลล์, เรนเดอร์, ดิจิทัล, แดชบอร์ด, สปอนเซอร์, เทรนเนอร์, อีเมล`);
  const values = list(`3 กระปุก, 400 บริษัท, 12 ชั่วโมง, 45 นาที, 1,290 บาท, 2.5 ลิตร, 80%, 3 เทคนิค, 6 ขั้นตอน, 500 กรัม, 31 ธันวาคม, 5 มกราคม 2569,
    14 กุมภาพันธ์, วันที่ 12.12, 10.30 น., ปี 2569, เดือนมกราคม, สามเดือน, 128 GB, iPhone 17, SPF 50, เบอร์ 5, 5 โมงเย็น, เวอร์ชัน 2.0, ม.ค. 2569`);
  const sentences = [
    ...words.flatMap((word) => [`วันนี้{${word}}มาแล้วค่ะ`, `เรื่อง{${word}}ที่หลายคนถามกันมา`, `ของ{${word}} ก็ดีนะ ลองดูก่อนได้`]),
    ...values.flatMap((value) => [`ร้านนี้ลูกค้าถามหา {${value}} ทุกวันเลยค่ะ`, `จำไว้แค่ {${value}} แล้วค่อยเริ่มทำ`]),
    ...["{สวยๆ}ทั้งนั้น ใครเห็นก็ชอบ", "ค่อย{จริงๆ} ก็ได้นะคะ", "ของหมด{สต็อก}แล้วนะคะ รออีก {3 วัน}", "ส่งฟรีถึง {31 ธันวาคม}นี้เท่านั้น"],
  ];
  const items = ["น้ำดื่ม", "ไฟฉาย", "ถ่านสำรอง", "เสื้อกันฝน", "ยาประจำตัว", "แผนที่"];
  const marks: ((n: number) => string)[] = [
    (n) => `${n}. `, (n) => `${n}) `, (n) => `${"๐๑๒๓๔๕๖"[n]}. `, (n) => `ข้อ ${n} `, (n) => `ขั้นที่ ${n} `, (n) => `Step ${n} `, (n) => `#${n} `,
    (n) => ["", "ข้อแรก", "ข้อสอง", "ข้อสาม", "ข้อสี่", "ข้อห้า", "ข้อหก"][n], (n) => `${n}.`,
  ];
  for (const mark of marks) for (let size = 2; size <= items.length; size++) for (const [opening, gap] of [["ก่อนขึ้นดอยเตรียม ", " "], [`เตรียม ${size} อย่างนี้ `, " "], ["", "\n"]])
    sentences.push(opening + items.slice(0, size).map((item, i) => `^${mark(i + 1)}~${item}`).join(gap));

  const wrong: string[] = [];
  let read = 0;
  for (const marked of sentences) {
    const text = marked.replace(/[{}^~]/gu, "");
    const places = (sign: string) => [...marked].flatMap((letter, at) => letter === sign ? [marked.slice(0, at).replace(/[{}^~]/gu, "").length] : []);
    const [from, to, opens, ends] = ["{", "}", "^", "~"].map(places);
    for (const mode of MODES) {
      read++;
      const captions = captionsOf(text, mode);
      let at = 0;
      const starts = captions.map((caption) => {
        const start = text.indexOf(caption, at);
        at = start + caption.length;
        return start;
      });
      const stops = starts.map((start, i) => start + captions[i].length);
      const say = (what: string) => wrong.push(`${what}, ${mode}: ${captions.join(" | ")}`);
      if (captions.join("").replace(/\s/gu, "") !== text.replace(/\s/gu, "")) say("text changed");
      if (starts.some((start) => from.some((a, i) => start > a && start < to[i]))) say(`split in ${text}`);
      if (opens.some((open) => !starts.includes(open))) say("a list number does not open its caption");
      if (stops.some((stop) => ends.some((end, i) => stop > opens[i] && stop <= end))) say("a list number ends a caption");
    }
  }
  check(`${read} captioned sentences: words, amounts, dates and list numbers stay whole (${wrong.length} wrong)`, wrong.length === 0, wrong.slice(0, 60).join("\n        "));

  // These look like list numbers and are none.
  for (const text of ["ลดราคาวันที่ 12.12 เท่านั้น", "เกรด 3.5 ก็พอแล้ว", "เปิด 10.30 น. ทุกวัน", "ถ้าทำข้อ 1 แล้วค่อยไปต่อ"])
    check(`no list number: ${text}`, captionsOf(text, "4").every((caption) => !/^(?:12\.12|3\.5|10\.30|ข้อ 1)/u.test(caption)), captionsOf(text, "4").join(" | "));

  // A word that turns the meaning, a number and what it counts, and words that belong together: "~" marks where no
  // caption may end, "|" where one has to. One word at a time was asked for in mode 1, so there only the meaning counts.
  const short = (text: string) => enforceCardLineBudget(snapCardsToWordBoundaries(splitCaptionCards(text, 30), text)
    .map(({ startChar, endChar }) => ({ text: text.slice(startChar, endChar).trim(), startMs: startChar * 60, endMs: endChar * 60 })),
    tokenizeWords(text).map((word) => ({ ...word, startMs: word.startChar * 60, endMs: word.endChar * 60 })), text, "sentence", 80).map((caption) => caption.text);
  const torn: string[] = [];
  for (const [marked, one = false] of [
    ["ร้านนี้งด~รับ~บัตร 2 วัน ใครจะมาเตรียมเงินสดด้วย", true], ["หมอสั่งห้าม~กิน~เค็ม~เด็ดขาด|แล้วนัดอีกทีเดือนหน้า"], ["เปิดมาแปดเดือนยังขาย~ไม่~ได้~สัก~ชิ้นเลยค่ะ", true],
    ["ผลสำรวจพบว่า 8~ ใน~ 10~ คนนอน~ไม่~พอเพราะเล่นมือถือ", true], ["ป้าข้างบ้านเลิก~ขาย~ข้าว~แกง|แล้วหัน~มาปลูกผักส่งตลาด"], ["อย่า~โอนก่อนเห็นของจริง|ถ้าไม่~อยากโดนโกง", true],
    ["ทาวน์โฮม 2~ นอน 45~ ตร.ม. ราคา 3.2~ ล้าน~บาท"], ["คูปอง 200~ บาท|อยู่~ใน~กล่องพัสดุรอบนี้"], ["ต้องไม่~ต่ำกว่า 30 |บรรทัด~ที่~สองดูค่า PA"],
    ["ตู้เย็นโล่งเหลือ~แต่~ไข่สองฟองกับน้ำปลา"], ["นั่งรอจนดึก|แล้ว~เดินกลับบ้านคนเดียวทุกคืน"], ["รอบสุดท้าย 21.30~ น. |มาช้าไม่~คืน~เงิน"], ["Stop~ scrolling and don't~ buy this phone before you watch", true], ["ความเงียบคือสิ่ง~ที่เด็กในบ้านกลัวมากกว่าเสียงฟ้าร้อง"], ["วางกระถางไว้ใกล้~หน้าต่างแล้วใบจะไม่เหลืองเร็ว"], ["ถ้าไฟกะพริบบ่อยๆ |แปลว่าปลั๊ก~พ่วงเริ่มร้อนเกินไป"],
    // No Thai syllable ends in "ห": the segmenter reads "พาหมา" as พาห + มา.
    ["เมื่อวานพา~ห~มาไปฉีดวัคซีนรวม"], ["ผักลดราคาเหลือถุงละ~สิบ~บาทที่ตลาดเช้า"], ["ค่าเน็ตบ้านแพงขึ้นตั้ง~สอง~ร้อย~กว่า~บาทเลยค่ะ"], ["ห้ามเสียบเพราะมันกิน~ไฟเกือบ~ 1,500~ วัตต์"],
  ] as [string, boolean?][]) {
    const text = marked.replace(/[~|]/gu, ""), at = (sign: string) => [...marked].flatMap((letter, i, all) => letter === sign ? [all.slice(0, i).join("").replace(/[~|]/gu, "").trimEnd().length] : []);
    for (const mode of one ? MODES : MODES.slice(1)) {
      const captions = mode === "sentence" ? short(text) : captionsOf(text, mode);
      let end = 0;
      const ends = captions.map((caption) => end = text.indexOf(caption, end) + caption.length);
      if (captions.join("").replace(/\s/gu, "") !== text.replace(/\s/gu, "") || at("~").some((place) => ends.includes(place)) || at("|").some((place) => mode !== "1" && !ends.includes(place))) torn.push(`${mode}: ${captions.join(" | ")}`);
    }
  }
  check("captions keep a turned meaning, a counted number and an \"and then\" together", torn.length === 0, torn.join("\n        "));

  // A clip from before looks were numbered keeps the captions it was saved with.
  const saved: Record<string, string> = {
    "เตรียม 1. น้ำดื่ม 2. ไฟฉาย 3. ถ่านสำรอง":
      "เตรียม|1.|น้ำ|ดื่ม|2.|ไฟฉาย|3.|ถ่าน|สำรอง / เตรียม 1.|น้ำดื่ม|2.|ไฟฉาย 3.|ถ่านสำรอง / เตรียม 1.|น้ำดื่ม 2.|ไฟฉาย 3.|ถ่านสำรอง / เตรียม 1.|น้ำดื่ม 2.|ไฟฉาย 3.|ถ่านสำรอง / เตรียม 1. น้ำดื่ม 2. ไฟฉาย 3. ถ่านสำรอง",
    "ของหมดสต็อกแล้วนะคะ เหลือ 3 กระปุก":
      "ของหมด|สต็|อกแล้ว|นะคะ|เหลือ|3|กระปุก / ของหมด|สต็อกแล้ว|นะคะ|เหลือ 3|กระปุก / ของหมดสต็|อกแล้วนะคะ|เหลือ 3 กระปุก / ของหมดสต็อก|แล้วนะคะ|เหลือ 3 กระปุก / ของหมดสต็อกแล้วนะคะ เหลือ 3 กระปุก",
    "ส่งฟรีถึง 31 ธันวาคมนี้ ที่เกาะพะงัน":
      "ส่ง|ฟรี|ถึง 31|ธันวาคม|นี้|ที่|เกาะพะงัน / ส่งฟรี|ถึง 31|ธันวาคมนี้|ที่เกาะพะงัน / ส่งฟรีถึง 31|ธันวาคมนี้ ที่เกาะพะงัน / ส่งฟรีถึง 31|ธันวาคมนี้ ที่เกาะพะงัน / ส่งฟรีถึง 31 ธันวาคมนี้ ที่เกาะพะงัน",
    "โอมากาเสะกับสตรีทอาร์ตที่บาร์เซโลน่า":
      "โอ|มา|กา|เสะ|กับสตรี|ทอาร์ต|ที่|บาร์|เซ|โลน่|า / โอมา|กาเสะ|กับสตรี|ทอาร์ตที่|บาร์เซ|โลน่า / โอมากา|เสะกับสตรี|ทอาร์ตที่บาร์|เซโลน่า / โอมากาเสะ|กับสตรีทอาร์ตที่|บาร์เซโลน่า / โอมากาเสะกับสตรีทอาร์ตที่บาร์เซโลน่า",
  };
  for (const [text, captions] of Object.entries(saved))
    check(`saved clip: ${text.slice(0, 24)}`, withLookText(undefined, () => MODES.map((mode) => captionsOf(text, mode).join("|")).join(" / ")) === captions);
}

if (failures > 0) {
  console.error(`\n${failures} check(s) FAILED`);
  process.exit(1);
}
console.log("\nAll word-boundary checks passed ✓");
