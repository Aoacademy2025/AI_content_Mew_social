// Regression proof for HERO-147:
//   1. ElevenLabs multi-chunk 1-char alignment reconciliation (fail-open on large mismatches)
//   2. Gemini transcribe JSON repair + responseMimeType wiring
//   3. Markdown (** / *), quote, and ellipsis (...) cursor matching in split-script
// Run: npx tsx scripts/verify-hero-147-subtitle-tts-transcribe.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildCaptionsFromCards,
  buildWordsFromTiming,
  mapCardTextsToRangesTolerant,
  mergeCharAlignments,
  mergeSegmentTiming,
  reconcileCharAlignment,
  snapCardsToWordBoundaries,
  splitScriptForTts,
  splitSentenceCards,
  type CardPiece,
  type ScriptCard,
  type TtsCharAlignment,
  type TtsTiming,
} from "../src/lib/tts-timing";
import { parseGeminiTranscribeJson } from "../src/lib/transcribe-timeline";

function makeSyntheticAlignment(text: string, stepSec = 0.05, startOffsetSec = 0): TtsCharAlignment {
  const characters = Array.from(text);
  const startSec = characters.map((_, i) => Number((startOffsetSec + i * stepSec).toFixed(4)));
  const endSec = characters.map((_, i) => Number((startOffsetSec + (i + 1) * stepSec).toFixed(4)));
  return { characters, startSec, endSec };
}

function assertFullCoverage(cards: ScriptCard[], fullText: string, label: string) {
  assert.ok(cards.length > 0, `${label}: non-empty cards`);
  assert.ok(
    cards.every((c, i) => c.endChar > c.startChar && (i === 0 || c.startChar >= cards[i - 1].endChar)),
    `${label}: cards strictly ordered and non-overlapping`,
  );
  const joined = cards.map((c) => fullText.slice(c.startChar, c.endChar)).join("").replace(/\s+/g, "");
  assert.equal(joined, fullText.replace(/\s+/g, ""), `${label}: 100% visible char coverage`);
}

// ---------------------------------------------------------------------------
// 1) ElevenLabs multi-chunk 1-char alignment reconciliation
// ---------------------------------------------------------------------------
function verifyElevenLabsAlignmentReconciliation() {
  // Build a realistic >1500-char multi-chunk Thai script (1,820-char class)
  const sentence = "การวางแผนการเงินหลังเกษียณอายุควรเริ่มตั้งแต่วันนี้เพื่อให้มีอิสระในการใช้ชีวิตอย่างสบายใจ";
  const lines = Array.from({ length: 20 }, (_, i) => `ข้อที่ ${i + 1} ${sentence}`);
  const fullText = lines.join("\n").trim();
  const chunks = splitScriptForTts(fullText, 1500);
  assert.equal(chunks.length, 2, "script splits into 2 ElevenLabs chunks");
  assert.ok(/\s$/.test(chunks[0].text), "chunk 0 ends with whitespace seam (newline/space)");

  // Exact production bug: synthesizeElevenLabsV3 trims chunks[0].text before
  // calling ElevenLabs, so chunk 0's alignment is 1 char shorter (1819 vs 1820).
  const trimmedChunk0Text = chunks[0].text.trim();
  assert.equal(trimmedChunk0Text.length, chunks[0].text.length - 1, "chunk 0 trim drops exactly 1 char");

  const chunk0Raw = makeSyntheticAlignment(trimmedChunk0Text, 0.04, 0.02);
  const chunk0DurSec = chunk0Raw.endSec[chunk0Raw.endSec.length - 1] + 0.18; // trailing silence
  const chunk1Raw = makeSyntheticAlignment(chunks[1].text.trim(), 0.04, 0.01);
  const chunk1DurSec = chunk1Raw.endSec[chunk1Raw.endSec.length - 1] + 0.12;

  // 1a. Per-chunk reconciliation (exact path wired in src/app/api/videos/tts/route.ts)
  const rec0 = reconcileCharAlignment(chunk0Raw, chunks[0].text, { chunkDurationSec: chunk0DurSec });
  const rec1 = reconcileCharAlignment(chunk1Raw, chunks[1].text, { chunkDurationSec: chunk1DurSec });
  assert.ok(rec0 !== null, "chunk 0 reconciles missing trailing newline");
  assert.ok(rec1 !== null, "chunk 1 reconciles exact match");
  assert.equal(rec0.edits, 1);
  assert.equal(rec0.whitespaceEdits, 1);
  assert.equal(rec0.letterEdits, 0);
  assert.equal(rec1.edits, 0);

  // Every matched character in chunk 0 keeps its EXACT untouched ElevenLabs timestamps
  for (let i = 0; i < trimmedChunk0Text.length; i++) {
    assert.equal(rec0.alignment.characters[i], trimmedChunk0Text[i]);
    assert.equal(rec0.alignment.startSec[i], chunk0Raw.startSec[i], `chunk 0 char ${i} startSec exact`);
    assert.equal(rec0.alignment.endSec[i], chunk0Raw.endSec[i], `chunk 0 char ${i} endSec exact`);
  }
  // Inserted trailing newline sits cleanly between last char end and chunk duration
  const lastIdx0 = chunks[0].text.length - 1;
  assert.equal(rec0.alignment.characters[lastIdx0], chunks[0].text[lastIdx0]);
  assert.equal(rec0.alignment.startSec[lastIdx0], chunk0Raw.endSec[chunk0Raw.endSec.length - 1]);
  assert.equal(rec0.alignment.endSec[lastIdx0], chunk0DurSec);

  const merged = mergeCharAlignments([rec0.alignment, rec1.alignment], [chunk0DurSec, chunk1DurSec]);
  assert.equal(merged.characters.join(""), fullText, "merged alignment text === fullText");

  const timing: TtsTiming = {
    provider: "elevenlabs",
    segments: mergeSegmentTiming([
      { text: chunks[0].text, durationMs: Math.round(chunk0DurSec * 1000) },
      { text: chunks[1].text, durationMs: Math.round(chunk1DurSec * 1000) },
    ]),
    chars: merged,
  };
  const words = buildWordsFromTiming(timing, fullText);
  const captions = buildCaptionsFromCards(splitSentenceCards(fullText, 40), timing, fullText);
  assert.ok(words.length > 50, "word clock built from reconciled alignment");
  assert.ok(captions.length > 10, "captions built from reconciled alignment");
  assert.ok(
    words.every((w, i) => w.endMs > w.startMs && (i === 0 || w.startMs >= words[i - 1].endMs)),
    "reconciled word timeline is strictly monotonic",
  );

  // 1b. Post-merge reconciliation directly on merged (1819 vs 1820) also succeeds
  const rawMerged = mergeCharAlignments([chunk0Raw, chunk1Raw], [chunk0DurSec, chunk1DurSec]);
  assert.equal(rawMerged.characters.length, fullText.length - 1);
  const recMerged = reconcileCharAlignment(rawMerged, fullText);
  assert.ok(recMerged !== null, "post-merge 1-char discrepancy reconciles cleanly");
  assert.equal(recMerged.alignment.characters.join(""), fullText);
  assert.equal(recMerged.whitespaceEdits, 1);
  const seamIndex = chunks[0].text.length - 1;
  assert.equal(recMerged.alignment.startSec[seamIndex], rawMerged.endSec[seamIndex - 1]);
  assert.equal(recMerged.alignment.endSec[seamIndex], rawMerged.startSec[seamIndex]);

  // 1c. Tiny dropped punctuation + whitespace normalization (e.g. \n → space + dropped quote)
  const punctText = 'เขาพูดว่า "ประหยัดวันนี้สบายวันหน้า"\nจริงไหมครับทุกคน';
  const elPunctVariant = "เขาพูดว่า ประหยัดวันนี้สบายวันหน้า จริงไหมครับทุกคน";
  const recPunct = reconcileCharAlignment(makeSyntheticAlignment(elPunctVariant), punctText);
  assert.ok(recPunct !== null, "dropped quotes + newline→space reconciles cleanly");
  assert.equal(recPunct.alignment.characters.join(""), punctText);
  assert.equal(recPunct.punctuationEdits, 2);
  assert.equal(recPunct.whitespaceEdits, 1);
  assert.equal(recPunct.letterEdits, 0);

  // 1d. Fail-open: large/real spoken text mismatches MUST return null
  const truncatedChunk0 = makeSyntheticAlignment(trimmedChunk0Text.slice(0, -15));
  assert.equal(
    reconcileCharAlignment(truncatedChunk0, chunks[0].text),
    null,
    "15 dropped spoken chars fails open (returns null)",
  );
  const differentScript = makeSyntheticAlignment("ข้อความอื่นที่ไม่เกี่ยวกับสคริปต์นี้เลยสักคำเดียว".repeat(10));
  assert.equal(
    reconcileCharAlignment(differentScript, chunks[0].text),
    null,
    "unrelated text fails open (returns null)",
  );
  const shortText = "สวัสดีครับผมชื่อมิว";
  assert.equal(
    reconcileCharAlignment(makeSyntheticAlignment("สวัสดีครับผม"), shortText),
    null,
    "short script missing spoken chars fails open (returns null)",
  );

  // 1e. Route source contract
  const ttsRoute = readFileSync("src/app/api/videos/tts/route.ts", "utf8");
  assert.match(ttsRoute, /reconcileCharAlignment/, "tts route wires reconcileCharAlignment");
  assert.match(ttsRoute, /dropping char timing/, "tts route retains fail-open drop path");

  console.log("  PASS  1) ElevenLabs alignment reconciliation + fail-open guards");
}

// ---------------------------------------------------------------------------
// 2) Gemini transcribe JSON repair & responseMimeType
// ---------------------------------------------------------------------------
function verifyGeminiTranscribeJsonRepair() {
  // 2a. Clean valid JSON
  const cleanJson = JSON.stringify({
    captions: [
      { text: "สวัสดีครับ", startMs: 0, endMs: 1200, tag: "hook" },
      { text: "วันนี้มาคุยเรื่องการออมเงิน", startMs: 1250, endMs: 3600, tag: "body" },
    ],
    words: [
      { word: "สวัสดีครับ", startMs: 0, endMs: 1200 },
      { word: "วันนี้", startMs: 1250, endMs: 1700 },
    ],
    fullText: "สวัสดีครับ วันนี้มาคุยเรื่องการออมเงิน",
  });
  const cleanRes = parseGeminiTranscribeJson(cleanJson);
  assert.ok(cleanRes.parsed !== null && cleanRes.repaired === false, "clean JSON parses directly");
  assert.equal(cleanRes.parsed.captions?.length, 2);

  // 2b. Markdown-fenced + prose-wrapped JSON
  const fenced = `นี่คือผลลัพธ์ JSON:\n\`\`\`json\n${cleanJson}\n\`\`\`\nเรียบร้อยครับ`;
  const fencedRes = parseGeminiTranscribeJson(fenced);
  assert.ok(fencedRes.parsed !== null, "fenced + prose-wrapped JSON parses");
  assert.equal(fencedRes.parsed.captions?.length, 2);

  // 2c. Exact production truncation failure: truncated mid-object in captions[]
  // (previously match[0] ended at `}` of caption #2, so repaired.endsWith("}")
  //  was true, closing="" and JSON.parse failed with 0 captions!)
  const truncatedMidCaptions =
    '{"captions":['
    + '{"text":"ข้อแรกที่ต้องรู้","startMs":0,"endMs":1800,"tag":"hook"},'
    + '{"text":"คือการแบ่งเงินก่อนใช้","startMs":1850,"endMs":4200,"tag":"body"},'
    + '{"text":"อย่าเพิ่งรีบซื้อของที่ยังไม่จำเป';
  const truncCapRes = parseGeminiTranscribeJson(truncatedMidCaptions);
  assert.ok(truncCapRes.parsed !== null && truncCapRes.repaired === true, "truncated mid-captions repaired");
  assert.equal(truncCapRes.parsed.captions?.length, 2, "salvages all 2 complete captions");
  assert.equal(truncCapRes.parsed.captions?.[1]?.endMs, 4200);

  // 2d. Truncated mid-object inside words[] after captions[] completed
  const truncatedMidWords =
    '{"captions":['
    + '{"text":"การ์ดหนึ่ง","startMs":0,"endMs":1500,"tag":"hook"},'
    + '{"text":"การ์ดสอง","startMs":1550,"endMs":3200,"tag":"body"}'
    + '],"words":['
    + '{"word":"การ์ดหนึ่ง","startMs":0,"endMs":1500},'
    + '{"word":"การ์ด","startMs":1550,"endMs":2300},'
    + '{"word":"สอ","startM';
  const truncWordsRes = parseGeminiTranscribeJson(truncatedMidWords);
  assert.ok(truncWordsRes.parsed !== null && truncWordsRes.repaired === true, "truncated mid-words repaired");
  assert.equal(truncWordsRes.parsed.captions?.length, 2, "all captions preserved");
  assert.equal(truncWordsRes.parsed.words?.length, 2, "complete words before truncation salvaged");

  // 2e. Truncated right inside fullText after captions[] and words[] completed
  const truncatedFullText =
    '{"captions":[{"text":"ทดสอบ","startMs":0,"endMs":1000,"tag":"hook"}],'
    + '"words":[{"word":"ทดสอบ","startMs":0,"endMs":1000}],'
    + '"fullText":"ทดสอบข้อความที่ยังไม่จบ';
  const truncFullRes = parseGeminiTranscribeJson(truncatedFullText);
  assert.ok(truncFullRes.parsed !== null && truncFullRes.repaired === true, "truncated fullText repaired");
  assert.equal(truncFullRes.parsed.captions?.length, 1);
  assert.equal(truncFullRes.parsed.words?.length, 1);

  // 2f. Trailing comma + raw newline inside string
  const messyJson =
    '{"captions":[{"text":"บรรทัดแรก\nบรรทัดสอง","startMs":0,"endMs":2000,"tag":"hook"},],"words":[{"word":"บรรทัดแรก","startMs":0,"endMs":1000},]}';
  const messyRes = parseGeminiTranscribeJson(messyJson);
  assert.ok(messyRes.parsed !== null && messyRes.repaired === true, "trailing commas + raw newline repaired");
  assert.equal(messyRes.parsed.captions?.length, 1);
  assert.equal(messyRes.parsed.words?.length, 1);

  // 2g. Corrupted interior caption object (unescaped double quotes) followed by many valid captions
  const interiorBroken =
    '{"captions":['
    + '{"text":"เปิดคลิป","startMs":0,"endMs":1000,"tag":"hook"},'
    + '{"text":"เขาพูดว่า "จริงเหรอ" แบบนี้เลย","startMs":1050,"endMs":2400,"tag":"body"},'
    + '{"text":"ข้อที่หนึ่ง","startMs":2450,"endMs":3500,"tag":"body"},'
    + '{"text":"ข้อที่สอง","startMs":3550,"endMs":4800,"tag":"body"},'
    + '{"text":"กดติดตามไว้เลย","startMs":4850,"endMs":6000,"tag":"cta"}'
    + '],"words":['
    + '{"word":"เปิดคลิป","startMs":0,"endMs":1000},'
    + '{"word":"กดติดตาม","startMs":4850,"endMs":6000}'
    + ']}';
  const surgicalRes = parseGeminiTranscribeJson(interiorBroken);
  assert.ok(surgicalRes.parsed !== null && surgicalRes.repaired === true, "interior quote corruption salvaged");
  assert.equal(
    surgicalRes.parsed.captions?.length,
    4,
    `salvages all 4 valid captions around the corrupted one (got ${surgicalRes.parsed.captions?.length})`,
  );
  assert.equal(surgicalRes.parsed.words?.length, 2, "words array also salvaged");

  // 2h. Plain text / non-JSON garbage fails open cleanly
  const plain = parseGeminiTranscribeJson("นี่คือข้อความธรรมดาไม่มีโครงสร้างเจสันเลย");
  assert.equal(plain.parsed, null, "plain text returns parsed: null");
  const brokenJunk = parseGeminiTranscribeJson("{ not valid json at all");
  assert.equal(brokenJunk.parsed, null, "unrecoverable junk returns parsed: null");

  // 2i. Route source contracts
  const transcribeRoute = readFileSync("src/app/api/videos/transcribe/route.ts", "utf8");
  assert.match(transcribeRoute, /responseMimeType:\s*"application\/json"/, "transcribe sets responseMimeType");
  assert.match(transcribeRoute, /parseGeminiTranscribeJson\(/, "transcribe calls parseGeminiTranscribeJson");
  assert.match(transcribeRoute, /!p\.thought/, "transcribe filters thought parts safely");

  console.log("  PASS  2) Gemini transcribe JSON repair + responseMimeType contract");
}

// ---------------------------------------------------------------------------
// 3) Markdown / quote / ellipsis cursor matching in split-script
// ---------------------------------------------------------------------------
function verifySplitScriptFormattingMatcher() {
  // 3a. Production log 1: expected "*" got "อ" near "…**อายุ 60-70…"
  {
    const script = "คนไทยวัย **อายุ 60-70** ปี ควรวางแผน *สุขภาพและการเงิน* ให้พร้อม";
    const pieces: CardPiece[] = [
      { text: "คนไทยวัย", tag: "hook" },
      { text: "อายุ 60-70 ปี" },
      { text: "ควรวางแผน สุขภาพและการเงิน" },
      { text: "ให้พร้อม", tag: "cta" },
    ];
    const r = mapCardTextsToRangesTolerant(script, pieces, 28);
    assert.ok(r !== null, "markdown bold/italic: result exists");
    assert.equal(r.rejected, 0, `markdown bold/italic: 0 rejected (got ${r.rejected}, mismatch=${r.firstMismatch})`);
    assert.equal(r.accepted, 4);
    assertFullCoverage(r.cards, script, "markdown bold/italic");
    assert.equal(script.slice(r.cards[1].startChar, r.cards[1].endChar), "**อายุ 60-70** ปี");
    assert.ok(
      snapCardsToWordBoundaries(r.cards, script).every((c, i, a) => i === 0 || c.startChar >= a[i - 1].endChar),
      "markdown bold/italic: snapCardsToWordBoundaries stays ordered",
    );
  }

  // 3b. Production log 2: expected "\"" got "ป" (straight + curly quotes dropped/normalized)
  {
    const script = 'เขาบอกผมว่า "ประหยัดวันนี้สบายวันหน้า" และ ‘อย่าลืมลงทุน’ ด้วยนะ';
    const pieces: CardPiece[] = [
      { text: "เขาบอกผมว่า", tag: "hook" },
      { text: "ประหยัดวันนี้สบายวันหน้า" },
      { text: "และ 'อย่าลืมลงทุน'" },
      { text: "ด้วยนะ", tag: "cta" },
    ];
    const r = mapCardTextsToRangesTolerant(script, pieces, 28);
    assert.ok(r !== null, "quotes: result exists");
    assert.equal(r.rejected, 0, `quotes: 0 rejected (got ${r.rejected}, mismatch=${r.firstMismatch})`);
    assert.equal(r.accepted, 4);
    assertFullCoverage(r.cards, script, "quotes");
    assert.equal(script.slice(r.cards[1].startChar, r.cards[1].endChar), '"ประหยัดวันนี้สบายวันหน้า"');
  }

  // 3c. Production log 3: expected "." got "เ" near "…งอย่างเดียว ... เมื่อมอง…"
  {
    const script = "ไม่ใช่แค่เก่งอย่างเดียว ... เมื่อมองภาพรวมแล้ว…คุณจะเห็นคำตอบ ...";
    const pieces: CardPiece[] = [
      { text: "ไม่ใช่แค่เก่งอย่างเดียว", tag: "hook" },
      { text: "เมื่อมองภาพรวมแล้ว..." },
      { text: "คุณจะเห็นคำตอบ", tag: "cta" },
    ];
    const r = mapCardTextsToRangesTolerant(script, pieces, 28);
    assert.ok(r !== null, "ellipsis: result exists");
    assert.equal(r.rejected, 0, `ellipsis: 0 rejected (got ${r.rejected}, mismatch=${r.firstMismatch})`);
    assert.equal(r.accepted, 3);
    assertFullCoverage(r.cards, script, "ellipsis");
  }

  // 3d. LLM inserts breath-cut "..." (per prompt example) when script has none
  {
    const script = "มึงเคยคิดปะ ว่าความรู้ที่เรียนมาใช้จริงไม่ได้";
    const pieces: CardPiece[] = [
      { text: "มึงเคยคิดปะ...", tag: "hook" },
      { text: "ว่าความรู้ที่เรียนมาใช้จริงไม่ได้" },
    ];
    const r = mapCardTextsToRangesTolerant(script, pieces, 28);
    assert.ok(r !== null && r.rejected === 0 && r.accepted === 2, "LLM-added breath ellipsis accepted");
    assertFullCoverage(r.cards, script, "LLM-added breath ellipsis");
    // Iron rule: returned card text is sliced verbatim from original script (no invented "...")
    assert.equal(script.slice(r.cards[0].startChar, r.cards[0].endChar), "มึงเคยคิดปะ");
  }

  // 3e. Iron rule guards — real text edits MUST STILL BE REJECTED
  {
    // Single decimal period dropped (1.5 -> 15) must reject
    const decimalScript = "ราคา 1.5 ล้านบาทครับ คุ้มมากจริงๆ";
    const decRes = mapCardTextsToRangesTolerant(
      decimalScript,
      [{ text: "ราคา 15 ล้านบาทครับ" }, { text: "คุ้มมากจริงๆ" }],
      28,
    );
    assert.ok(decRes !== null && decRes.rejected === 1 && decRes.accepted === 1, "dropped decimal point rejected");
    assertFullCoverage(decRes.cards, decimalScript, "decimal rejection");

    // Spoken Thai word edit (มั้ย -> ไหม) must reject
    const wordScript = "รู้มั้ยว่าทำไมคนรวยถึงทำแบบนี้ ลองฟังดูครับ";
    const wordRes = mapCardTextsToRangesTolerant(
      wordScript,
      [{ text: "รู้ไหมว่าทำไมคนรวยถึงทำแบบนี้" }, { text: "ลองฟังดูครับ" }],
      28,
    );
    assert.ok(wordRes !== null && wordRes.rejected === 1 && wordRes.accepted === 1, "altered Thai word rejected");
    assertFullCoverage(wordRes.cards, wordScript, "word-edit rejection");

    // Formatting-only junk piece must not falsely match empty span
    const junkRes = mapCardTextsToRangesTolerant(
      "สวัสดีครับทุกคน วันนี้มีเคล็ดลับดีๆ",
      [{ text: "..." }, { text: "สวัสดีครับทุกคน" }, { text: "วันนี้มีเคล็ดลับดีๆ" }],
      28,
    );
    assert.ok(junkRes !== null && junkRes.rejected === 1 && junkRes.accepted === 2, "formatting-only junk piece rejected");
    assertFullCoverage(junkRes.cards, "สวัสดีครับทุกคน วันนี้มีเคล็ดลับดีๆ", "junk piece rejection");
  }

  console.log("  PASS  3) split-script Markdown / quote / ellipsis matching + iron rule guards");
}

verifyElevenLabsAlignmentReconciliation();
verifyGeminiTranscribeJsonRepair();
verifySplitScriptFormattingMatcher();
console.log("\nHERO-147 subtitle/TTS/transcribe verification PASSED ✓");
