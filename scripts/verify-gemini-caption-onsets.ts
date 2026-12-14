import assert from "node:assert/strict";
import { test } from "node:test";
import { tokenizeWords } from "../src/lib/tts-timing";
import { selectAcousticSubtitleClock } from "../src/lib/acoustic-subtitle-selection";
import { findEarlySubtitleCards, subtitleQualityShouldFailJob, validateSubtitleQuality } from "../src/lib/mcp/subtitle-quality";

test("restore พอ + กลับ at the ICU overlap without changing genuine พอก", () => {
  for (const text of ["พอกลับถึงบ้าน", "พอกลับมา", "พอกลับไป", "พอกลับจากงาน"]) {
    assert.deepEqual(tokenizeWords(text).slice(0, 2).map(w => w.word), ["พอ", "กลับ"]);
  }
  assert.deepEqual(tokenizeWords("พอกหน้า").map(w => w.word), ["พอก", "หน้า"]);
  assert.equal(tokenizeWords("พอกลับถึงบ้าน")[1].startChar, 2);
  assert.equal(tokenizeWords("พอกโคลน")[0].word, "พอก");
});

const text = "บ้าน ลอง เก็บ";
const tokens = tokenizeWords(text);
const starts = [200, 1460, 1710];
const chars = tokens.flatMap((t, i) => Array.from(t.word, (_, k) => ({
  startChar: t.startChar, endChar: t.endChar,
  startMs: starts[i] + 50 * k, endMs: starts[i] + 50 * k + 40,
  confidence: i === 1 && k === 1 ? .02 : .98,
})));
const remote = tokens.map((w, i) => ({ ...w, startMs: starts[i], endMs: starts[i] + 200 }));
const pause = [{ startMs: 500, endMs: 1450 }];
function select(silenceIntervals = pause, existingWords = remote, mode: "apply" | "shadow" = "apply", characters = chars) {
  return selectAcousticSubtitleClock({
    text, maxCardChars: 38, existingTimingSource: "tts_segment_timing", silenceIntervals, existingWords,
    result: {
      evidence: { status: "aligned", applied: false, mode, version: "test", modelRevision: "test", durationMs: 1 },
      clock: { version: "test", modelRevision: "test", audioHash: "x", textHash: "y", audioDurationMs: 2400, characters },
    },
  });
}

test("a pause before an uncertain word is excluded without upgrading its confidence", () => {
  const r = select(pause, []);
  assert.equal(r.replacement?.words[1].startMs, 1460);
  assert.equal(r.replacement?.words[0].endMs, 390);
  assert.equal(r.replacement?.words[2].startMs, 1710);
  assert.equal(r.evidence.verifiedWordCount, 2);
  assert.equal(r.evidence.status, "partial");
  assert.equal(r.evidence.uncertainRanges?.[0].startMs, 1460);
});

test("matching source offsets corroborate a soft first character even without a detected pause", () => {
  const soft = chars.map((c, i) => i === 4 ? { ...c, confidence: .36 } : i === 5 ? { ...c, confidence: .99 } : c);
  const matching = remote.map((w, i) => i === 1 ? { ...w, startMs: 1280 } : w);
  assert.equal(select([], matching, "apply", soft).replacement?.words[1].startMs, 1460);
  assert.equal(select([], [], "apply", soft).replacement?.words[1].startMs, 390);
});

test("no evidence, unrelated pauses, weak first spikes and shadow mode never force a new onset", () => {
  assert.equal(select([], []).replacement?.words[1].startMs, 390);
  assert.equal(select([{ startMs: 590, endMs: 1010 }], []).replacement?.words[1].startMs, 390);
  assert.equal(select(pause, [], "shadow").replacement, undefined);
  const weak = chars.map((c, i) => i === 4 ? { ...c, confidence: .01 } : c);
  assert.equal(select(pause, remote, "apply", weak).replacement?.words[1].startMs, 390);
});

const qa = {
  script: "บ้าน ลอง เก็บ", timingSource: "forced_alignment" as const, audioDurationMs: 2400,
  speechCoverage: { source: "ctc_alignment" as const, spokenEndMs: 1950 },
  captions: [{ text: "บ้าน", startMs: 200, endMs: 500 }, { text: "ลอง เก็บ", startMs: 600, endMs: 1950 }],
};
test("a card that leads the first spoken word is reported by index without blocking export", () => {
  const report = validateSubtitleQuality({ ...qa, acousticWords: remote });
  assert(report.status === "warning");
  assert.equal(report.code, "card_before_speech");
  assert.equal(report.captionIndex, 1);
  assert.equal(subtitleQualityShouldFailJob(report), false);
  assert.equal(validateSubtitleQuality(qa).status, "passed");
  assert.equal(validateSubtitleQuality({ ...qa, acousticWords: remote.slice(1) }).status, "passed");
  assert.equal(validateSubtitleQuality({ ...qa, acousticWords: remote,
    captions: [qa.captions[0], { ...qa.captions[1], startMs: 1300 }] }).status, "passed");
});

test("a pause inside a previous word or at the end of a weak word is not a leading pause", () => {
  assert.equal(select([{ startMs: 200, endMs: 390 }], []).replacement?.words[1].startMs, 390);
  assert.equal(select([{ startMs: 1500, endMs: 1900 }], []).replacement?.words[1].startMs, 390);
  const stale = remote.map(w => ({ ...w, startChar: w.startChar + 1 }));
  assert.equal(select([], stale).replacement?.words[1].startMs, 390);
});

test("report all early cards by source position even when repeated or regrouped", () => {
  const words = tokenizeWords("บ้าน บ้าน บ้าน").map((w, i) => ({ ...w, startMs: i * 1000, endMs: i * 1000 + 500 }));
  const cards = words.map((w, i) => ({ text: w.word, startMs: i * 700, endMs: i * 700 + 500 }));
  assert.deepEqual(findEarlySubtitleCards(cards, words, 2500), [1, 2]);
  assert.deepEqual(findEarlySubtitleCards([cards[0], { ...cards[1], text: "บ้าน บ้าน" }], words, 2500), [1]);
  assert.deepEqual(findEarlySubtitleCards(cards, words.slice(0, 2), 2500), []);
  assert.deepEqual(findEarlySubtitleCards(cards, words, 2400), []);
  assert.deepEqual(findEarlySubtitleCards(cards.map((c, i) => ({ ...c, startMs: i * 1000 - 299 })), words, 2500), []);
});
