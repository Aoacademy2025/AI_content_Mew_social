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

// The karaoke box runs from spoken word to spoken word, also on a short card.
type Said = readonly (readonly [string, number, number])[];
const boxMarkup = (text: string, frame: number, words: Said | null, dur = 30, font = "Kanit") => renderToStaticMarkup(
  renderSubtitle(
    text, "#FFFFFF", 66, false, "karaoke-box", font, 900, frame, dur, "karaoke", "#F59E0B",
    { look: 2, highlightKeywords: true, ...(words ? { wordTimings: words.map(([word, startFrame, endFrame]) => ({ word, startFrame, endFrame })) } : {}) },
  ),
).replace(/[\u2060\u200B]/gu, "");
const activeWord = (html: string) => /data-active-word="true"[^>]*>([^<]+)</u.exec(html)?.[1];
const pour = [["วาง", 0, 6], ["ถ้วย", 6, 20], ["ลง", 20, 30]] as const;
assert(
  [0, 3, 10, 19, 21, 29].map((frame) => activeWord(boxMarkup("วางถ้วยลง", frame, pour))).join(" ") === "วาง วาง ถ้วยลง ถ้วยลง ถ้วยลง ถ้วยลง",
  "karaoke box rests on each spoken word while it is said, and a short helper stays with its word",
);
const called = [["หนู", 0, 6], ["จ๋า", 6, 12], ["มา", 12, 18], ["ลอย", 18, 30]] as const;
assert([2, 8, 20].map((frame) => activeWord(boxMarkup("หนูจ๋ามาลอย", frame, called))).join(" ") === "หนูจ๋า หนูจ๋า มาลอย", "whoever is called is one word, and what follows is another");
const bar = boxMarkup("วางถ้วยลง", 15, pour);
assert(/data-running-box="rest"[^>]*background-color:#F59E0B/u.test(bar) && /data-active-word="true" style="color:#[0-9A-F]{6}/iu.test(bar), "the word being said sits on a box in the accent colour");
assert(!bar.includes("data-keyword-highlight"), "karaoke has one moving focus, no second lit word");
assert(
  Array.from({ length: 30 }, (_, frame) => boxMarkup("วางถ้วยลง", frame, pour).replace(/<[^>]+>/gu, "")).every((shown) => shown === "วางถ้วยลง"),
  "the moving box never changes the text",
);
assert(boxMarkup("วางถ้วยลง", -1, pour) === boxMarkup("วางถ้วยลง", 0, pour), "a still sample shows the box on its first word");

// The box changes words in two frames and every box holds a whole word, so no letter is ever cut.
const boxesAt = (html: string) => html.split(/<span style="position:relative/u).slice(1).map((word) => ({
  kind: /data-running-box="(\w+)"/u.exec(word)?.[1] ?? "", at: /left:([^;]+);right:([^;]+);/u.exec(word)?.slice(1).join(" ") ?? "",
}));
const track = Array.from({ length: 30 }, (_, frame) => boxesAt(boxMarkup("วางถ้วยลง", frame, pour)));
assert(track.flat().every((box) => !box.kind || box.at === "-0.105em -0.105em"), "a box always runs from gap to gap around one whole word");
assert(track.slice(0, 7).map((boxes) => boxes.map((box) => box.kind).join("|")).join(" ") === "rest| rest| rest| rest| move|trace trace|move |rest",
  "the box changes over two frames and is there when the word is heard");
assert(track.every((boxes) => boxes.filter((box) => box.kind === "rest" || box.kind === "move").length === 1), "exactly one word is fully lit in every frame");
assert(!boxMarkup("วางถ้วยลง", 4, pour).includes("linear-gradient"), "no word is shown in two inks");
const quickWords = [["กิน", 0, 2], ["ข้าว", 2, 4], ["เช้า", 4, 30]] as const;
assert(!/NaN|undefined/u.test(Array.from({ length: 30 }, (_, frame) => boxMarkup("กินข้าวเช้า", frame, quickWords)).join("")), "very short words keep a valid box");

// What a listener hears as one word is one stop, whatever the script.
const stops = (text: string) => {
  const seen: string[] = [];
  for (let frame = 0; frame < 300; frame++) {
    const word = activeWord(boxMarkup(text, frame, null, 300));
    if (word && seen.at(-1) !== word) seen.push(word);
  }
  return seen.join("|");
};
for (const [text, expected] of [
  ["ยกขึ้นดื่ม", "ยกขึ้น|ดื่ม"],
  ["ร้านนี้เปิดมา 20 ปีแล้วครับ", "ร้านนี้|เปิดมา|20|ปีแล้วครับ"],
  ["วันนี้ลดราคา 50% ทุกสาขา", "วันนี้|ลด|ราคา|50%|ทุกสาขา"],
  ["ใช้ AI ช่วยเขียนแคปชันได้เลย", "ใช้|AI|ช่วยเขียน|แคปชันได้เลย"],
  ["ลองตั้งกล้องให้ต่ำลงอีกหน่อย", "ลองตั้ง|กล้อง|ให้ต่ำลง|อีกหน่อย"],
  ["ทำไมคนถึงไม่ค่อยออมเงิน", "ทำไม|คน|ถึงไม่ค่อยออม|เงิน"],
  ["เดินไปสถานีรถไฟกันเถอะ", "เดินไป|สถานีรถไฟกัน|เถอะ"],
  ["แบตหมดเร็วทำยังไงดี", "แบต|หมด|เร็ว|ทำ|ยังไง|ดี"],
  ["แบตเตอรี่หมดเร็ว", "แบตเตอรี่|หมด|เร็ว"],
] as const) assert(stops(text) === expected, `spoken words of ${text}: ${expected}`);

// The box and the plate leave room for stacked marks in every caption font.
const em = (html: string, name: string) => Number(new RegExp(`(?<![a-z-])${name}:(?:calc\\(50% - )?(-?[\\d.]+)em`, "u").exec(html)?.[1]);
for (const [font, up, down] of [
  ["Kanit", 0.744, 0.62], ["Sarabun", 0.872, 0.78], ["Prompt", 0.75, 0.615], ["Mitr", 0.732, 0.715], ["Noto Sans Thai", 0.739, 0.575],
  ["K2D", 0.888, 0.77], ["Bai Jamjuree", 0.835, 0.735], ["Krub", 0.822, 0.71], ["Pridi", 0.785, 0.675], ["Chonburi", 0.72, 0.64],
  ["Itim", 0.633, 0.69], ["IBM Plex Sans Thai", 0.855, 0.655],
] as const) {
  const html = boxMarkup("น้ำผึ้งปู่", 15, null, 30, `'${font}', sans-serif`);
  const top = em(html, "top"), height = em(html, "height"), line = Number(/line-height:([\d.]+)/u.exec(html)?.[1]);
  assert(top >= up + 0.02 && height - top >= down + 0.02, `${font}: tone marks and low vowels stay inside the running box`);
  assert(line / 2 + em(html, "padding-top") >= top && line / 2 + em(html, "padding-bottom") >= height - top, `${font}: the plate holds the box`);
  for (const preset of ["news", "box", "box-rounded", "box-white", "karaoke-box"] as const) {
    const plate = renderToStaticMarkup(renderSubtitle("น้ำผึ้งปู่", preset === "box-white" ? "#111827" : "#FFFFFF", 66, false, preset, font, 900, 9, 30, "pop", "#DC2626", { look: 2, highlightKeywords: true }));
    assert(0.69 + em(plate, "padding-top") > up && 0.69 + em(plate, "padding-bottom") > down, `${font} on ${preset}: no mark leaves the plate`);
  }
}

// A dark accent on a dark plate is the bar itself with light text, never a white patch.
const litWord = (preset: Parameters<typeof renderSubtitle>[4], accent: string) => /style="([^"]*)" data-keyword-highlight|data-keyword-highlight="true" style="([^"]*)"/u.exec(
  renderToStaticMarkup(renderSubtitle("ไปถึงสถานีรถไฟ", preset === "box-white" ? "#111827" : "#FFFFFF", 66, false, preset, "Kanit", 900, 9, 30, "none", accent, { look: 2, highlightKeywords: true })),
)?.slice(1).join("") ?? "";
assert(/color:#ffffff;background-color:#DC2626/iu.test(litWord("news", "#DC2626")), "dark red on the news plate is a red bar with white text");
assert(/color:#FACC15/iu.test(litWord("news", "#FACC15")) && !litWord("news", "#FACC15").includes("background"), "a bright accent on the news plate stays coloured text");
assert(/background-color:#050609/iu.test(litWord("box-white", "#FACC15")), "a bright accent on a white plate keeps its dark patch");

// A word lit by colour reads at 4.5:1 on its own ground, whatever accent is chosen, and keeps its hue.
const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const luminance = (hex: string) => channels(hex).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const hueOf = (hex: string) => {
  const [r, g, b] = channels(hex) as [number, number, number], max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  return 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
};
for (const accent of ["#E11D48", "#F43F5E", "#DC2626", "#7C3AED", "#2563EB", "#075985", "#15803D", "#8B5CF6", "#F59E0B", "#FACC15"]) {
  for (const [preset, ground] of [
    ["bold-shadow", 0.022], ["shadow", 0.022], ["stroke", 0.022], ["pop-outline", 0.022], ["box", 0.022], ["box-rounded", 0.022],
    ["karaoke-box", 0.022], ["news", 0.008], ["box-white", 1], ["box-yellow", 0.77],
  ] as const) {
    const css = litWord(preset, accent), color = /(?:^|;)color:(#[0-9a-f]{6})/iu.exec(css)?.[1], own = /background-color:(#[0-9a-f]{6})/iu.exec(css)?.[1];
    assert(color && contrast(luminance(color), own ? luminance(own) : ground) >= 4.45, `${accent} on ${preset} is readable`);
    if (!own) { const turn = Math.abs(hueOf(color) - hueOf(accent)); assert(Math.min(turn, 360 - turn) < 4, `${accent} on ${preset} keeps its hue`); }
  }
}
assert(/color:#F59E0B/iu.test(litWord("bold-shadow", "#F59E0B")), "an accent that already reads well is not touched");

// A vague thing alone stays plain; with the rest of its name it is lit.
const lit = (text: string) => [...renderToStaticMarkup(renderSubtitle(text, "#FFFFFF", 66, false, "box", "Kanit", 900, 9, 30, "none", "#FACC15", { look: 2, highlightKeywords: true }))
  .matchAll(/data-keyword-highlight="true"[^>]*>([^<]+)</gu)].map((match) => match[1]!.replace(/[\u2060\u200B]/gu, "")).join("|");
for (const [text, expected] of [
  ["อีกมุมที่คนไม่ค่อยเห็น", ""], ["ลองเปลี่ยนมุมถ่าย", ""], ["ใช้เวลาให้คุ้มที่สุด", "คุ้ม"], ["เจอมุมร่มไม้", "มุมร่มไม้"],
  ["เดินเข้าประตูหิน", "ประตูหิน"], ["ทั้งที่บ้านหลังนี้", "บ้าน"],
] as const) assert(lit(text) === expected, `lit in ${text}: ${expected || "nothing"} (got ${lit(text) || "nothing"})`);

// A value is lit from its first to its last sign with its unit, amounts of one kind all or none, and a name whole.
for (const [text, whole] of [
  ["โทรจองโต๊ะ 089-111-2233", ["089-111-2233"]], ["แอดไลน์ @baanrim ได้เลย", ["@baanrim"]], ["ดูที่ baanrim.co.th", ["baanrim.co.th"]], ["เหลือ 1,290 บาท", ["1,290 บาท"]],
  ["ถึง 14 มีนาคม 2570", ["14 มีนาคม 2570"]], ["วันนี้ขายได้ 64 กระทง", ["64 กระทง"]], ["แจกอีก 12 เข่งนะคะ", ["12 เข่ง"]], ["ไม่ต้องเสียเงินหมื่น", ["เสียเงินหมื่น"]], ["เปิด 08.30-17.00 น.", ["08.30-17.00 น."]], ["จาก 450 บาท เหลือ 390 บาท", ["450 บาท", "390 บาท"]],
] as const) assert(lit(text).replace(/\|/gu, "").replace(/\s/gu, "").includes(whole.join("").replace(/\s/gu, "")) || whole.every((value) => lit(text).split("|").join("").replace(/\s/gu, "").includes(value.replace(/\s/gu, ""))), `${whole.join(" and ")} lit as a whole in ${text} (got ${lit(text)})`);

for (const text of ["โทร 1669 ทันที", "กด 45 ฟรี", "จ่าย 150 แล้ว"]) assert(!/ทันที|แล้ว/u.test(lit(text)), `no unit in ${text} (got ${lit(text)})`);

// A word that names a colour is lit in that colour or stays plain, never in another one.
const colored = (text: string, preset: "box-rounded" | "news" | "box-white" | "stroke", accent: string) => {
  const html = renderToStaticMarkup(renderSubtitle(text, preset === "box-white" ? "#111827" : "#FFFFFF", 66, false, preset, "Kanit", 900, 9, 30, "none", accent, { look: 2, highlightKeywords: true }));
  return [...html.matchAll(/data-keyword-highlight="true" style="([^"]*)">([^<]+)</gu)]
    .map(([, css, word]) => `${word!.replace(/[\u2060\u200B]/gu, "")} ${/background-color:/u.test(css!) ? "bar" : /(?:^|;)color:(#[0-9A-Fa-f]{6})/u.exec(css!)?.[1]}`).join("|");
};
for (const [text, preset, accent, expected] of [
  ["ค่อยคนจนเป็นสีเขียว", "box-rounded", "#FACC15", "สีเขียว #4ADE80"],
  ["ผสมสีน้ำเงินลงไป", "stroke", "#FFE500", "สีน้ำเงิน #60A5FA"],
  ["ดอกไม้สีม่วงบานแล้ว", "news", "#DC2626", "ดอกไม้สีม่วง #C084FC"],
  // The accent already is that colour.
  ["เลือกสีเหลืองสดใส", "box-rounded", "#F59E0B", "สีเหลือง #F59E0B"],
  ["รถสีแดงคันนี้", "news", "#DC2626", "รถสีแดง bar"],
  // Not a colour this card can show: the thing keeps the accent, the colour stays plain.
  ["กระเป๋าสีดำใบเดิม", "box-rounded", "#FACC15", "กระเป๋า #FACC15"],
  ["เสื้อแดงดำลายใหม่", "box-rounded", "#FACC15", "เสื้อ #FACC15"],
  ["ดอกไม้สีม่วงบานแล้ว", "box-white", "#075985", "ดอกไม้ #075985"],
  ["ค่อยคนจนเป็นสีเขียว", "box-white", "#075985", ""],
  ["หน้าแดงเพราะแดด", "box-white", "#075985", ""],
  // The letters of a colour in another word.
  ["แกงเขียวหวานร้านดัง", "box-rounded", "#FACC15", "แกงเขียวหวาน #FACC15"],
  ["ศึกแดงเดือดคืนนี้", "box-rounded", "#FACC15", ""],
  ["พี่แดงขายผักสด", "box-rounded", "#FACC15", "ผักสด #FACC15"],
  ["ลดราคาเสื้อสีแดง 50%", "box-rounded", "#FACC15", "50% #FACC15"],
] as const) assert(colored(text, preset, accent) === expected, `${preset}: ${text} lights ${expected || "nothing"} (got ${colored(text, preset, accent) || "nothing"})`);
for (const tone of ["#4ADE80", "#60A5FA", "#C084FC", "#FF5C5C"]) assert(contrast(luminance(tone), 0.022) >= 4.5, `${tone} reads on a dark card`);

// The place in a list is drawn beside the words and only for a real place.
const numbered = (preset: "box-rounded" | "box-white" | "hormozi" | "stroke", pointNumber?: number, accent = "#F59E0B") => renderToStaticMarkup(
  renderSubtitle("คอยล์สกปรกไหม", "#FFFFFF", 64, false, preset, "Kanit", 900, 9, 30, "pop", accent, { look: 2, pointNumber }));
for (const preset of ["box-rounded", "box-white", "hormozi", "stroke"] as const) {
  assert(/aria-hidden="true" data-point-number="2"[^>]*>2</u.test(numbered(preset, 2)), `${preset} shows the number`);
  assert(textContent(numbered(preset, 2)).replace(/^2/u, "").replace(/\u200B/gu, "") === "คอยล์สกปรกไหม", `${preset} keeps the words as they are`);
  for (const wrong of [0, 8, 1.5, Number.NaN]) assert(numbered(preset, wrong) === numbered(preset), `${preset} ignores ${wrong}`);
}
assert(numbered("box-white", 1, "#FFFFFF").includes("background-color:#111827"), "a number that would not show on the card takes the ink of the card");

console.log("\n✅ SUBTITLE TEXT RENDER CHECKS PASSED");
