import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildHeroSubtitleOverlayConfig } from "../src/lib/hero-editorial";
import { protectSubtitleWordBreaks, renderSubtitle } from "../src/remotion/renderSubtitle";
import {
  captionsForStoryFilmEditorial,
  createDefaultStoryFilmEditorialConfig,
  DEFAULT_STORY_FILM_EDITORIAL_CONFIG,
  parseStoryFilmCaptionTrack,
  parseStoryFilmEditorialConfig,
  storyFilmCaptionTrackFromTtsTiming,
  storyFilmEditInOneLook,
  storyFilmSubtitleDesign,
  validateStoryFilmEditorialConfig,
} from "../src/lib/story-film-editorial";
import { buildCanonicalCaptionsFromAlignedWords } from "../src/lib/mcp/subtitle-quality";
import { tokenizeWords, type TtsTiming } from "../src/lib/tts-timing";
import { editorialDraftOf } from "../src/app/(dashboard)/ai-studio/story-film/editorial-draft";

const spoken = "คืนหนึ่ง มิวพบข้อความที่ไม่ควรอยู่บนจอ";
const characters = Array.from(spoken);
const timing: TtsTiming = {
  provider: "elevenlabs",
  segments: [{ text: spoken, startMs: 0, durationMs: 8_000 }],
  chars: {
    characters,
    startSec: characters.map((_, index) => index * 8 / characters.length),
    endSec: characters.map((_, index) => (index + 1) * 8 / characters.length),
  },
};

const track = storyFilmCaptionTrackFromTtsTiming(timing, 8_000, "elevenlabs_alignment");
assert.ok(track && track.captions.length > 0 && track.words.length > 0, "ElevenLabs alignment becomes a durable caption track");
assert.equal(parseStoryFilmCaptionTrack(JSON.parse(JSON.stringify(track)))?.source, "elevenlabs_alignment");

const editorial = createDefaultStoryFilmEditorialConfig(spoken, 8_000);
const validated = validateStoryFilmEditorialConfig({
  ...editorial,
  subtitleMode: "2",
  subtitleStylePreset: "box-rounded",
  subtitleTextEffect: "fade",
  subtitleFontSize: 60,
  subtitleFontWeight: 600,
  textOverlays: [{ sceneKey: "scene-01", text: "ข้อความที่ไม่มีใครควรเห็น" }],
}, 8_000);
const captions = captionsForStoryFilmEditorial({
  editorial: validated,
  track,
  scenes: [{ sceneKey: "scene-01", startMs: 0, endMs: 4_000, sourceExcerpt: spoken }],
});
assert.ok(captions.some((caption) => caption.text === "ข้อความที่ไม่มีใครควรเห็น"), "scene text replaces only its caption window");

const config = buildHeroSubtitleOverlayConfig({
  baseVideoUrl: "http://127.0.0.1:3000/api/renders/base.mp4",
  captions,
  durationMs: 8_000,
  design: storyFilmSubtitleDesign(validated),
  headlineHook: validated.headlineHook,
});
assert.equal(config.subtitleStylePreset, "box-rounded");
assert.equal(config.headlineHook?.enabled, true);
assert.ok(config.keywordPopups.length > 0 && config.durationInFrames === 240);
assert.equal(config.keywordPopups[0]?.size, 60, "MCP subtitle size must reach the shared Hero renderer");
assert.equal(config.keywordPopups[0]?.fontWeight, 600, "MCP subtitle weight must reach the shared Hero renderer");

const renderedSubtitle = renderSubtitle(
  "เดือนพฤษภาคม 2025 อัลลัน บรูกส์ ชาวแคนาดา",
  "#FFFFFF",
  60,
  false,
  "box-rounded",
  "'Kanit', 'Noto Sans Thai', sans-serif",
  600,
  0,
  60,
  "fade",
  "#FFE500",
);
const renderedStyles: Array<Record<string, unknown>> = [];
function collectStyles(node: unknown) {
  if (!node || typeof node !== "object") return;
  const element = node as { props?: { style?: Record<string, unknown>; children?: unknown } };
  if (element.props?.style) renderedStyles.push(element.props.style);
  const children = element.props?.children;
  if (Array.isArray(children)) children.forEach(collectStyles);
  else collectStyles(children);
}
collectStyles(renderedSubtitle);
assert.match(
  protectSubtitleWordBreaks("อัลลัน"),
  /\u2060/u,
  "a short Thai proper name must be protected as one author-delimited token",
);
const displayRegressionText = "เรื่องนี้มาจากคำฟ้องของบรูกส์ และความสัมพันธ์ก็ได้รับผลกระทบแล้ว เมื่อคุยนานต่อเนื่องเราอาจเห็นด้วยกับเขาทุกเรื่อง คนนอกวงมองไม่เห็นว่าเรากำลังหลงทาง";
const graphemeSegmenter = new Intl.Segmenter("th", { granularity: "grapheme" });
const protectedDisplayText = protectSubtitleWordBreaks(displayRegressionText);
for (const term of ["บรูกส์", "ผลกระทบ", "ต่อเนื่อง", "ทุกเรื่อง", "มองไม่เห็น", "หลงทาง"]) {
  const protectedTerm = Array.from(graphemeSegmenter.segment(term), (part) => part.segment).join("\u2060");
  assert.ok(
    protectedDisplayText.includes(protectedTerm),
    `Thai display wrapping must keep ${term} on one side of a line break`,
  );
}
assert.equal(
  protectedDisplayText.replaceAll("\u2060", ""),
  displayRegressionText,
  "display-only Thai break protection must preserve every authored character",
);
assert.ok(
  renderedStyles.some((style) => style.wordBreak === "keep-all" && style.overflowWrap === "normal"),
  "Thai subtitles must wrap only at safe word boundaries, never at arbitrary characters",
);

const thaiRegressionSource = [
  "เรื่องนี้มาจากคำฟ้องของบรูกส์ และคดียังไม่ได้ตัดสินนะครับ",
  "ชื่อเสียง และความสัมพันธ์ก็ได้รับผลกระทบแล้ว",
  "ต่อมาบริษัทเพิ่มคำเตือนให้พักเมื่อคุยนานต่อเนื่อง ส่วนคดีนี้ยังไม่ตัดสินครับ",
].join("\n");
const thaiRegressionWords = tokenizeWords(thaiRegressionSource).map((word, index) => ({
  ...word,
  startMs: index * 180,
  endMs: index * 180 + 160,
}));
const narrowThaiCaptions = buildCanonicalCaptionsFromAlignedWords(
  thaiRegressionSource,
  thaiRegressionWords,
  27,
);
assert.ok(narrowThaiCaptions, "Thai regression fixture must build canonical captions");

const sentenceTrack = {
  version: 1 as const,
  source: "forced_alignment" as const,
  fullText: thaiRegressionSource,
  captions: narrowThaiCaptions,
  words: thaiRegressionWords,
};
const sentenceCaptions = captionsForStoryFilmEditorial({
  editorial: {
    ...createDefaultStoryFilmEditorialConfig(thaiRegressionSource, 12_000),
    subtitleMode: "sentence",
  },
  track: sentenceTrack,
  scenes: [{
    sceneKey: "scene-01",
    startMs: 0,
    endMs: 12_000,
    sourceExcerpt: thaiRegressionSource,
  }],
});
assert.ok(
  sentenceCaptions.length < narrowThaiCaptions.length,
  "Story Film sentence mode must regroup a dense alignment into readable phrase cards",
);
assert.ok(
  sentenceCaptions.every((caption) => caption.endMs - caption.startMs >= 1_000),
  "Story Film sentence cards must remain on screen for at least one second",
);
const brokenProtectedTerms = ["บรูกส์", "ผลกระทบ", "ต่อเนื่อง"].filter((term) =>
  sentenceCaptions.some((caption, index, all) => (
    index < all.length - 1
    && `${caption.text}${all[index + 1].text}`.includes(term)
    && !caption.text.includes(term)
    && !all[index + 1].text.includes(term)
  )),
);
assert.deepEqual(
  brokenProtectedTerms,
  [],
  "Story Film phrase cards must not split real Thai names or compounds",
);

const compressedWords = thaiRegressionWords.map((word, index) => ({
  ...word,
  startMs: index,
  endMs: index + 1,
}));
assert.equal(
  parseStoryFilmCaptionTrack({ ...sentenceTrack, words: compressedWords }),
  null,
  "a forced alignment that compresses many spoken words into milliseconds must fail closed",
);

// One look for the whole film: its title, how its captions are drawn and how their words are grouped.
{
  const text = "ร้านกาแฟในหมู่บ้านเปิดตั้งแต่หกโมงเช้า ลูกค้าประจำมารอก่อนเปิดทุกวัน";
  const words = tokenizeWords(text).map((word, i) => ({ ...word, startMs: i * 200, endMs: i * 200 + 180 }));
  const old = parseStoryFilmEditorialConfig({
    ...DEFAULT_STORY_FILM_EDITORIAL_CONFIG,
    subtitleMode: "3",
    headlineHook: { enabled: true, headline: "ร้านกาแฟในหมู่บ้าน", durationMs: 8_000, preset: "viral", topPercent: 20, fontFamily: "Kanit", fontWeight: 600 },
  });
  const cards = (film: typeof old) => captionsForStoryFilmEditorial({
    editorial: film, track: { version: 1, source: "forced_alignment", fullText: text, captions: [], words }, scenes: [],
  }).map((caption) => caption.text);
  const looks = (film: typeof old) => [film.headlineHook.look, storyFilmSubtitleDesign(film).look];
  const shown = (film: typeof old) => JSON.parse(JSON.stringify(film)) as typeof old;
  // What the browser and the chat send back: every field they know, never one they do not.
  const sent = (film: typeof old, title: object = {}, more: object = {}) =>
    validateStoryFilmEditorialConfig({ ...film, ...more, headlineHook: { ...film.headlineHook, look: undefined, leadText: undefined, ...title } });

  assert.deepEqual(cards(old), ["ร้านกาแฟในหมู่บ้าน", "เปิดตั้งแต่หก", "โมงเช้า", "ลูกค้าประจำมา", "รอก่อนเปิด", "ทุกวัน"], "a saved film keeps its cards");
  for (const change of [sent(old), sent(old, { headline: "พาดหัวใหม่" }), sent(old, { durationMs: 5_000, fontSize: 90 }), sent(old, {}, { subtitleFontSize: 72, subtitlePosition: "top" })]) {
    const saved = storyFilmEditInOneLook(change, old);
    assert.deepEqual(looks(saved), [undefined, undefined], "words, times and sizes are no new style");
    assert.ok(!("look" in saved.headlineHook) && !("leadText" in saved.headlineHook));
  }
  for (const change of [sent(old, { preset: "news" }), sent(old, {}, { subtitleStylePreset: "box-rounded" })]) {
    const saved = storyFilmEditInOneLook(change, old);
    assert.deepEqual(looks(saved), [2, 2], "another style for one of them is today's look for all");
    assert.notDeepEqual(cards(saved), cards(old));
    assert.deepEqual(looks(storyFilmEditInOneLook(sent(saved, { headline: "พาดหัวใหม่" }), saved)), [2, 2], "and it stays");
  }

  const fresh = parseStoryFilmEditorialConfig(createDefaultStoryFilmEditorialConfig("ก่อนนอนคืนนี้ ปิดปลั๊กให้ครบ แล้วค่อยนอน", 60_000));
  assert.deepEqual([looks(fresh), fresh.headlineHook.leadText], [[2, 2], "ก่อนนอนคืนนี้"], "a new film is made in today's look");
  const kept = storyFilmEditInOneLook(sent(fresh, { durationMs: 6_000 }), fresh);
  assert.deepEqual([looks(kept), kept.headlineHook.leadText], [[2, 2], "ก่อนนอนคืนนี้"], "an edit by a client that knows neither field");
  assert.equal(storyFilmEditInOneLook(sent(fresh, { headline: "คำใหม่" }), fresh).headlineHook.leadText, undefined, "new words have no old opening line");

  // An untouched form must read like the saved film: only then can the film be approved.
  for (const film of [old, fresh, kept, storyFilmEditInOneLook(sent(old, { preset: "clean" }), old)]) {
    assert.equal(JSON.stringify({ ...editorialDraftOf(shown(film)), textOverlays: [] }), JSON.stringify(film));
  }
}

const renderer = readFileSync("src/lib/story-film-render.server.ts", "utf8");
const presenterAlignment = readFileSync("src/lib/story-film-caption-alignment.server.ts", "utf8");
assert.match(renderer, /runRender\(/, "Story Film final burn must reuse Hero's Remotion render core");
assert.match(renderer, /buildHeroSubtitleOverlayConfig/, "Story Film must use the shared editorial contract");
assert.doesNotMatch(renderer, /\[V4\+ Styles\]|buildEditorialAss|ass='/, "the duplicate ASS subtitle path must stay removed");
assert.match(presenterAlignment, /resolveUploadTranscriptWords/, "presenter ASR words must align back to the exact authored script");
assert.match(presenterAlignment, /buildCanonicalCaptionsFromAlignedWords/, "presenter captions must keep canonical script text");

console.log("ok: provider timing becomes the canonical Story Film caption track");
console.log("ok: subtitle density, scene replacement, and Headline share Hero's overlay config");
console.log("ok: Story Film has no parallel ASS subtitle renderer");
console.log("ok: presenter uploads use Hero's canonical forced-alignment quality path");
