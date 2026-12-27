import { renderToStaticMarkup } from "react-dom/server";
import { renderSubtitle, segmentThaiDisplayWordBreaks, applyDisplayLineBreak } from "../src/remotion/renderSubtitle";

function assert(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(`FAIL: ${message}`);
  console.log(`✓ ${message}`);
}

function textContent(markup: string) {
  // WORD JOINER is an invisible layout control used to keep a Thai proper
  // name on one line. It must not count as authored subtitle content.
  return markup
    .replace(/<br\s*\/?\s*>/g, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/\u2060/gu, "")
    .replace(/\u00A0/gu, " ");
}

function markup(text: string, effect: "karaoke" | "highlight", frame: number) {
  return renderToStaticMarkup(renderSubtitle(
    text,
    "#FFFFFF",
    80,
    false,
    "shadow",
    "Kanit",
    900,
    frame,
    45,
    effect,
    "#F87171",
    { shadow: true },
  ));
}

function karaokeMarkup(text: string, frame: number, captionDurFrames: number) {
  return renderToStaticMarkup(renderSubtitle(
    text,
    "#FFE500",
    107,
    false,
    "stroke",
    "Kanit",
    900,
    frame,
    captionDurFrames,
    "karaoke",
    "#F87171",
  ));
}

function tokenStyle(renderedMarkup: string, token: string): string {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = renderedMarkup.match(new RegExp(`<span style="([^"]*)">${escaped}<\\/span>`));
  if (!match) throw new Error(`FAIL: rendered token ${JSON.stringify(token)} was not found`);
  return match[1];
}

function karaokeAccentFrames(text: string, token: string, captionDurFrames: number): number[] {
  return Array.from({ length: captionDurFrames }, (_, frame) => frame).filter((frame) => (
    tokenStyle(karaokeMarkup(text, frame, captionDurFrames), token).includes("color:#F87171")
  ));
}

const samples = [
  "ประมาณ 170,000 บาท",
  "ประมาณ 170 , 000 บาท",
  "ลด 50%",
  "ราคา ฿599",
  "บรรทัดแรก\nบรรทัดสอง",
];

for (const effect of ["karaoke", "highlight"] as const) {
  for (const sample of samples) {
    const paused = markup(sample, effect, -1);
    assert(textContent(paused) === sample, `${effect} pause preserves ${JSON.stringify(sample)}`);
    assert(!paused.includes("#FFFFFF60"), `${effect} pause does not dim later tokens`);

    for (const frame of [0, 15, 44]) {
      assert(
        textContent(markup(sample, effect, frame)) === sample,
        `${effect} frame ${frame} preserves source text`,
      );
    }
  }
}

assert(
  markup("หนึ่ง สอง", "karaoke", 0).includes("#F87171"),
  "karaoke playback retains active accent",
);

// Production regression from Thitima's export: numeric tokens must remain
// readable while another word is active. Presence in textContent alone is not
// enough — #FFE50060 was technically present but visually disappeared against
// real footage.
const inactiveNumericStyle = tokenStyle(karaokeMarkup("มา 6 เดือน", 0, 23), "6");
assert(
  inactiveNumericStyle.includes("color:#FFE500") && !inactiveNumericStyle.includes("#FFE50060"),
  "karaoke playback keeps an inactive numeric token fully opaque",
);

const oneDigitAccentFrames = karaokeAccentFrames("มา 6 เดือน", "6", 23);
assert(
  oneDigitAccentFrames.length >= 8,
  "karaoke gives a one-digit token at least 8 active frames at 30fps",
);

const trailingNumericAccentFrames = karaokeAccentFrames("ผู้หญิงวัย 41", "41", 28);
assert(
  trailingNumericAccentFrames.filter((frame) => frame < 24).length >= 4,
  "trailing numeric token is active before the final 4-frame caption fade",
);

for (const [text, phrase] of [
  ["ห้าทุ่มแล้วพรุ่งนี้จะโพสต์อะไรดี", "พรุ่งนี้"],
  ["ยอดเข้าวันนี้ 1470 บาท ลูกค้าให้ 5 ดาว", "วันนี้"],
  ["ชิมขนมสูตรต้นตำรับทุกวัน", "สูตรต้นตำรับ"],
  ["คะแนน 5 ดาว เพราะตอบใน 3 วิ", "5 ดาว"],
  ["คะแนน 5 ดาว เพราะตอบใน 3 วิ", "3 วิ"],
]) {
  const display = segmentThaiDisplayWordBreaks(text);
  const segmented = display.replace(/\u00A0/gu, " ");
  assert(segmented.replace(/[\u2060\u200B]/gu, "") === text, "layout leaves source text intact");
  assert(segmented.replace(/\u2060/gu, "").includes(phrase), `no soft split inside ${phrase}`);
  if (phrase.includes(" ")) assert(display.replace(/\u2060/gu, "").includes(phrase.replace(" ", "\u00A0")), "bind the unit after a space");
  for (const size of [62, 80, 120]) {
    assert(applyDisplayLineBreak(text, size).includes(phrase), `no forced split inside ${phrase} at ${size}`);
  }
}

// The highlight of a karaoke box is a bar that stops on every word, also on a short card.
const boxMarkup = (text: string, frame: number, words: readonly (readonly [string, number, number])[]) => renderToStaticMarkup(
  renderSubtitle(
    text, "#FFFFFF", 66, false, "karaoke-box", "Kanit", 900, frame, 30, "karaoke", "#F59E0B",
    { highlightKeywords: true, wordTimings: words.map(([word, startFrame, endFrame]) => ({ word, startFrame, endFrame })) },
  ),
).replace(/[\u2060\u200B]/gu, "");
const activeWord = (html: string) => /background:#F59E0B[^>]*>([^<]+)</u.exec(html)?.[1];
const pour = [["วาง", 0, 6], ["ถ้วย", 6, 20], ["ลง", 20, 30]] as const;
assert(
  [2, 5, 7, 19, 21, 29].map((frame) => activeWord(boxMarkup("วางถ้วยลง", frame, pour))).join(" ") === "วาง วาง ถ้วย ถ้วย ลง ลง",
  "karaoke box lights each word of a short card while that word is said",
);
const bar = boxMarkup("วางถ้วยลง", 10, pour);
assert(/background:#F59E0B;color:#[0-9A-F]{6}/iu.test(bar), "the word being said sits on a bar in the accent colour");
assert(!bar.includes("data-keyword-highlight"), "karaoke has one moving focus, no second lit word");
assert(
  [0, 10, 29].every((frame) => boxMarkup("วางถ้วยลง", frame, pour).replace(/<[^>]+>/gu, "") === "วางถ้วยลง"),
  "the moving bar never changes the text",
);

// A dark accent on a dark plate is the bar itself with light text, never a white patch.
const litWord = (preset: Parameters<typeof renderSubtitle>[4], accent: string) => /style="([^"]*)" data-keyword-highlight|data-keyword-highlight="true" style="([^"]*)"/u.exec(
  renderToStaticMarkup(renderSubtitle("ไปถึงสถานีรถไฟ", preset === "box-white" ? "#111827" : "#FFFFFF", 66, false, preset, "Kanit", 900, 9, 30, "none", accent, { highlightKeywords: true })),
)?.slice(1).join("") ?? "";
assert(/color:#ffffff;background:#DC2626/iu.test(litWord("news", "#DC2626")), "dark red on the news plate is a red bar with white text");
assert(/color:#FACC15/iu.test(litWord("news", "#FACC15")) && !litWord("news", "#FACC15").includes("background"), "a bright accent on the news plate stays coloured text");
assert(/background:#050609/iu.test(litWord("box-white", "#FACC15")), "a bright accent on a white plate keeps its dark patch");

console.log("\n✅ SUBTITLE TEXT RENDER CHECKS PASSED");
