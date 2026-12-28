import type { MotionTemplateConfig } from "../lib/motion-broll-catalog";
import { motionTextBoundaries } from "../lib/motion-text";
import { currencySign, spokenMoney } from "../lib/spoken-price";
import { isFirstLookText } from "../lib/look";
import { readableEarly, startsLate, withoutOwnMark } from "../lib/waiting-rows";
import { breakLines } from "./motion-lines";
import { motionClock } from "./motion-reveal";
import { remindedText } from "./object-art";
import { pictureWords } from "./picture-words";
import type { Brushes } from "./study-bento";

type Canvas = CanvasRenderingContext2D;
type Ink = string | CanvasGradient;
type Glass = (x: number, y: number, w: number, h: number, r: number, active: number) => void;

const turn = 2 * Math.PI;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const ease = (t: number, start: number, span: number) => 1 - (1 - clamp((t - start) / span)) ** 4;

/** The picture a phrase asks for. The first word that fits decides. */
const PICTURES = [
  ["summary", /สรุป|ทบทวน|ทวน(?:อีก|ซ้ำ)|recap|summar/iu],
  ["example", /ตัวอย่าง|เคส(?:จริง|ลูกค้า|ศึกษา)|กรณีศึกษา|example|casestudy/iu],
  ["try", /ทำตาม|ลองทำ|ลองใช้|ลงมือ|ฝึก|(?:ทด)?ลอง(?!จิ|กอง)|กดปุ่ม|คลิก|practice|try/iu],
  ["ai", /\bai\b|เอไอ|chatgpt|gemini|prompt/iu],
  ["choose", /หัวข้อ|เลือก|topic|choose|pick/iu],
  ["question", /คำถาม|ถาม|สงสัย|ทำไม|[?？]|question|ask(?!e)/iu],
  ["write", /เขียน|จด(?!ทะเบียน)|สคริปต์|วางบท|พิมพ์|write|script/iu],
  ["edit", /ตัดต่อ|ตัดคลิป|แก้(?!ว|ม)|ปรับ|ตั้งค่า|edit|adjust/iu],
  ["caption", /ซับ(?!ซ้อน|พอร์ต|น้ำ)|ตัวหนังสือ|คำบรรยาย|subtitle|caption/iu],
  ["film", /ถ่าย(?!รูป|ภาพ|ทอด)|(?:^|กด|ก่อน)อัด|วิดีโอ|คลิป|กล้อง|เลนส์|film|video|record/iu],
  ["photo", /รูป(?!แบบ)|ภาพ(?!รวม)|ดีไซน์|ออกแบบ|photo|design/iu],
  ["listen", /(?<!เสีย)ฟัง|listen/iu],
  ["voice", /พูด|เสียง(?!ดาย)|เล่า|อธิบาย|สอน|ไมค์|voice|speak/iu],
  ["chat", /คุย|แชต|แชท|ตอบ|คอมเมนต์|รีวิว|ทัก|ข้อความ|chat|message|reply/iu],
  ["people", /ลูกค้า|คนดู|ผู้ชม|ผู้ติดตาม|ทีม|กลุ่ม|นักเรียน|audience|customer|team/iu],
  ["money", /เงิน|บาท|ราคา|งบ|ขาย|กำไร|รายได้|ต้นทุน|money|price|budget|sell/iu],
  ["time", /เวลา|จังหวะ|นาที|ชั่วโมง|วินาที|ทุกวัน|กำหนดส่ง|time|minute|deadline/iu],
  ["send", /โพสต์|แชร์|อัปโหลด|ส่ง|เผยแพร่|post|share|publish|send/iu],
  ["growth", /เพิ่ม|เติบโต|โตขึ้น|ยอด|ผลลัพธ์|สถิติ|วัดผล|พัฒนา|grow|result|measure/iu],
  ["target", /เป้า|โฟกัส|จุดประสงค์|ตรงจุด|goal|target|focus/iu],
  ["search", /ค้น|หาข้อมูล|วิเคราะห์|สำรวจ|สังเกต|research|search|analy/iu],
  ["plan", /วางแผน|แผน(?!ก)|โครง(?!การ)|ขั้นตอน|ตาราง|จัดลำดับ|เตรียม|plan|outline|prepare/iu],
  ["check", /เช็[กค]|ตรวจ|ยืนยัน|check|review/iu],
  ["idea", /ไอเดีย|คิด|เคล็ดลับ|เทคนิค|เข้าใจ|เรียนรู้|idea|tip|learn/iu],
] as const satisfies readonly (readonly [string, RegExp])[];
export type StepPicture = typeof PICTURES[number][0];

const wordsOf = new Intl.Segmenter("th", { granularity: "word" });
/** A word inside another one (ภาพ in คุณภาพ, งบ in สงบ) or used in another sense names no picture. */
export function stepPicture(phrase: string): StepPicture | undefined {
  const words = remindedText(phrase), plain = pictureWords(words);
  const starts = new Set([...wordsOf.segment(words)].map(({ index }) => index));
  const opens = (at: number) => starts.has(at) || /[฀-๿]/u.test(words[at - 1]) !== /[฀-๿]/u.test(words[at]) || /\d/.test(words[at - 1]);
  const names = (named: RegExp, text: string) => [...text.matchAll(new RegExp(named, named.flags + "g"))].some(({ index }) => opens(index));
  return PICTURES.find(([kind, named]) => names(named, kind === "check" ? words : plain)
    || kind === "money" && spokenMoney(words).length > 0)?.[0];
}

/** One line picture inside a circle of radius 60 around the origin. `t` keeps it alive, in seconds; `sign` goes on the coin. */
function paintPicture(c: Canvas, b: Brushes, kind: StepPicture, ink: Ink, w: number, t: number, sign: string) {
  const { box, oval, line, stroke, fill, star } = b;
  const body = "#121d3c70", none = "transparent";
  const sheet = (x: number, y: number, width: number, height: number, r = 9) => { box(x, y, width, height, r, body); stroke(ink, w); };
  const ring = (x: number, y: number, rx: number, ry = rx) => { oval(x, y, rx, ry, body); stroke(ink, w); };
  const bubble = (x: number, y: number, width: number, height: number) => {
    c.beginPath();
    c.roundRect(x, y, width, height, 15);
    fill(body);
    stroke(ink, w);
    line(ink, w, x + 17, y + height, x + 14, y + height + 15, x + 34, y + height);
  };
  if (kind === "summary") {
    sheet(-35, -46, 70, 92);
    for (const [y, right] of [[-25, 19], [-7, 19], [11, 3]]) line(ink, w, -19, y, right, y);
    oval(29, 32, 19, 19, "#121d3c");
    stroke(ink, w);
    line(ink, w, 20, 32, 27, 39, 39, 24);
  } else if (kind === "example") {
    c.save();
    c.rotate(.14);
    sheet(-31, -45, 74, 74, 11);
    c.restore();
    box(-45, -31, 76, 76, 11, "#1a2450");
    stroke(ink, w);
    line(ink, w, -36, 30, -17, 4, -4, 19, 6, 9, 22, 30);
    oval(12, -11, 7, 7, ink);
  } else if (kind === "try") {
    for (let i = 0; i < 2; i++) {
      const wave = (t * .75 + i * .5) % 1;
      c.save();
      c.globalAlpha *= 1 - wave;
      oval(-9, -27, 9 + 25 * wave, 9 + 25 * wave, none);
      stroke(ink, w * .8);
      c.restore();
    }
    c.save();
    c.translate(0, 3 * Math.max(0, Math.sin(t * 4.7)));
    c.beginPath();
    c.moveTo(-17, 20);
    c.lineTo(-17, -26);
    c.arc(-9, -26, 8, Math.PI, 0);
    c.lineTo(-1, 0);
    c.bezierCurveTo(4, -9, 14, -6, 15, 3);
    c.bezierCurveTo(21, -5, 29, -1, 30, 7);
    c.bezierCurveTo(37, 3, 42, 8, 41, 17);
    c.bezierCurveTo(41, 36, 34, 48, 15, 50);
    c.bezierCurveTo(-4, 51, -10, 45, -19, 33);
    c.lineTo(-34, 14);
    c.bezierCurveTo(-39, 5, -28, 0, -17, 14);
    c.closePath();
    fill("#1a2450");
    stroke(ink, w);
    c.restore();
  } else if (kind === "ai") {
    sheet(-34, -34, 68, 68, 16);
    for (const i of [-18, 0, 18]) for (const side of [-1, 1]) {
      line(ink, w * .8, i, side * 35, i, side * 48);
      line(ink, w * .8, side * 35, i, side * 48, i);
    }
    star(0, 0, 20 + 2.5 * Math.sin(t * 3), ink);
  } else if (kind === "choose") {
    const chosen = 1;
    for (let i = 0; i < 3; i++) {
      const y = -34 + i * 34, on = i === chosen;
      box(-47, y - 13, 94, 26, 13, on ? "#5b63f0" : body);
      stroke(ink, on ? w * 1.15 : w * .7);
      oval(-33, y, 5.5, 5.5, on ? "#ffffff" : ink);
      line(on ? "#ffffff" : ink, w * .8, -19, y, on ? 11 : 26, y);
      if (on) line("#ffffff", w, 20, y, 27, y + 6, 37, y - 7);
    }
  } else if (kind === "question") {
    bubble(-46, -42, 92, 68);
    c.beginPath();
    c.arc(0, -17, 11, -Math.PI, .5 * Math.PI * .72);
    c.lineTo(0, 2);
    stroke(ink, w);
    oval(0, 13, w * .68, w * .68, ink);
  } else if (kind === "write") {
    sheet(-42, -44, 66, 88);
    for (const [y, right] of [[-24, 8], [-6, 8], [12, -8]]) line(ink, w, -27, y, right, y);
    c.save();
    c.translate(25, 12 + 2 * Math.sin(t * 5));
    c.rotate(.68);
    box(-8, -42, 16, 58, 4, "#1a2450");
    stroke(ink, w * .9);
    line(ink, w * .9, -8, 16, 0, 32, 8, 16);
    c.restore();
  } else if (kind === "edit") {
    for (const [i, x] of [-28, 0, 28].entries()) {
      const y = [-14, 17, -24][i] + 5 * Math.sin(t * 1.6 + i * 2);
      line(ink, w * .8, x, -44, x, 44);
      box(x - 11, y - 8, 22, 16, 7, "#5b63f0");
      stroke(ink, w * .8);
    }
  } else if (kind === "caption") {
    sheet(-50, -36, 100, 72, 12);
    line(ink, w, -34, 6, -8, 6);
    line(ink, w, 4, 6, 34, 6);
    line(ink, w, -34, 20, 12, 20);
  } else if (kind === "film") {
    sheet(-50, -35, 100, 70, 11);
    for (const side of [-1, 1]) for (let j = -1; j <= 1; j++) box(side * 39 - 3.5, j * 19 - 3.5, 7, 7, 2, ink);
    c.beginPath();
    c.moveTo(-11, -17);
    c.lineTo(18, 0);
    c.lineTo(-11, 17);
    c.closePath();
    fill(ink);
  } else if (kind === "photo") {
    sheet(-48, -39, 96, 78, 12);
    line(ink, w, -36, 26, -13, -3, 4, 16, 16, 4, 36, 26);
    oval(21, -17, 8, 8, ink);
  } else if (kind === "listen") {
    c.beginPath();
    c.arc(0, 2, 38, Math.PI, 0);
    stroke(ink, w);
    for (const side of [-1, 1]) {
      box(side * 38 - 10, 0, 20, 36, 9, "#5b63f0");
      stroke(ink, w);
    }
  } else if (kind === "voice") {
    line(ink, w, 0, 34, 0, 47);
    line(ink, w, -16, 48, 16, 48);
    c.beginPath();
    c.moveTo(-31, -4);
    c.arc(0, 2, 31, Math.PI, 0, true);
    c.lineTo(31, -4);
    stroke(ink, w);
    box(-18, -48, 36, 62, 18, "#5b63f0");
    stroke(ink, w);
    for (const y of [-29, -16]) line(ink, w * .7, -8, y, 8, y);
  } else if (kind === "chat") {
    bubble(-46, -42, 92, 66);
    for (let i = -1; i <= 1; i++) oval(i * 21, -9 - 4 * Math.max(0, Math.sin(t * 4 - i)), 6, 6, ink);
  } else if (kind === "people") {
    for (const [x, y, s] of [[-24, 4, .78], [24, 4, .78], [0, 0, 1]]) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.beginPath();
      c.moveTo(-27, 42);
      c.bezierCurveTo(-27, 2, 27, 2, 27, 42);
      c.closePath();
      fill("#1a2450");
      stroke(ink, w);
      oval(0, -20, 16, 16, "#1a2450");
      stroke(ink, w);
      c.restore();
    }
  } else if (kind === "money") {
    ring(0, 0, 42);
    oval(0, 0, 31, 31, none);
    stroke(ink, w * .5);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = '800 40px "Kanit", "Noto Sans Thai", sans-serif';
    c.fillStyle = ink;
    if (sign) c.fillText(sign, 0, 3);
    else oval(0, 0, 12, 12, ink);
  } else if (kind === "time") {
    ring(0, 0, 42);
    for (let i = 0; i < 4; i++) line(ink, w * .8, 33 * Math.cos(i * turn / 4), 33 * Math.sin(i * turn / 4), 36 * Math.cos(i * turn / 4), 36 * Math.sin(i * turn / 4));
    line(ink, w, 0, 0, 0, -23);
    line(ink, w, 0, 0, 19 * Math.cos(t * .9), 19 * Math.sin(t * .9));
  } else if (kind === "send") {
    c.save();
    c.translate(3 * Math.sin(t * 2.2), -3 * Math.sin(t * 2.2));
    c.beginPath();
    c.moveTo(-46, -4);
    c.lineTo(46, -40);
    c.lineTo(18, 42);
    c.lineTo(-3, 11);
    c.closePath();
    fill("#1a2450");
    stroke(ink, w);
    line(ink, w, -3, 11, 45, -39);
    c.restore();
  } else if (kind === "growth") {
    for (const [i, h] of [26, 44, 64].entries()) {
      box(-44 + i * 32, 44 - h, 22, h, 5, i === 2 ? "#5b63f0" : body);
      stroke(ink, w * .9);
    }
    line(ink, w, -42, 2, -14, -20, 4, -12, 36, -44);
    line(ink, w, 18, -45, 37, -45, 37, -27);
  } else if (kind === "target") {
    for (const r of [43, 27]) ring(0, 0, r);
    oval(0, 0, 10, 10, ink);
    line(ink, w, 0, 0, 34, -34);
    line(ink, w, 34, -34, 34, -48);
    line(ink, w, 34, -34, 48, -34);
  } else if (kind === "search") {
    ring(-8, -8, 31);
    line(ink, w * 1.5, 16, 16, 42, 42);
    line(ink, w * .8, -23, -10, -12, 2, 7, -18);
  } else if (kind === "plan") {
    sheet(-45, -40, 90, 82, 11);
    line(ink, w, -45, -16, 45, -16);
    for (const x of [-22, 22]) line(ink, w, x, -49, x, -33);
    for (let i = 0; i < 6; i++) oval(-24 + (i % 3) * 24, i < 3 ? 3 : 24, i === 1 ? 7 : 5, i === 1 ? 7 : 5, i === 1 ? "#ffffff" : ink);
  } else if (kind === "check") {
    sheet(-37, -40, 74, 86, 10);
    box(-16, -50, 32, 18, 6, "#5b63f0");
    stroke(ink, w * .9);
    line(ink, w * 1.2, -18, 6, -4, 20, 21, -11);
  } else {
    c.beginPath();
    c.arc(0, -12, 30, .72 * Math.PI, .28 * Math.PI);
    c.lineTo(12, 26);
    c.lineTo(-12, 26);
    c.closePath();
    fill(body);
    stroke(ink, w);
    line(ink, w, -9, 37, 9, 37);
    line(ink, w, -9, -8, 0, 2, 9, -8);
    line(ink, w, 0, 2, 0, 24);
    for (const a of [-2.6, -1.57, -.54]) line(ink, w * .8, 43 * Math.cos(a), -12 + 43 * Math.sin(a), 51 * Math.cos(a), -12 + 51 * Math.sin(a));
  }
}

function wrapped(c: Canvas, text: string, width: number, font: (size: number) => string, largest: number) {
  for (let size = largest; ; size -= 2) {
    c.font = font(size);
    const wide = (words: string) => c.measureText(words).width;
    if (wide(text) <= width) return { size, lines: [text] };
    if (size <= largest - 6 || largest <= 24) {
      let best: string[] | null = null, least = Infinity;
      for (const i of motionTextBoundaries(text)) {
        const two = [text.slice(0, i).trim(), text.slice(i).trim()];
        const longest = Math.max(...two.map(wide));
        if (two.every(Boolean) && longest < least) { least = longest; best = two; }
      }
      if (best && least <= width) return { size, lines: best };
    }
    if (size <= 15) return { size, lines: [text] };
  }
}

const CAPTION_LINE = 682;
/** Smaller letters than this cannot be read on a phone. */
const READABLE = 27;
const LEADING = 1.24;

/** The finished picture stands still this long before the card ends, in seconds. */
const STILL = .8;
/** From one mark to the next, and how long the last one takes. */
const MARK_GAP = [.26, .4] as const;
const LAST_MARK = .5;

/**
 * When each line of a finished list gets its closing mark, or null when the card leaves too
 * soon after its last line. The marks land as late as they can, with the last words.
 */
export function closingMarks(at: readonly number[], total: number, lastLine: string): number[] | null {
  const gaps = at.length - 1, end = total - STILL - LAST_MARK;
  const heard = at[gaps] + Math.max(1.2, .3 + .085 * lastLine.length);
  const room = end - heard;
  if (room < gaps * MARK_GAP[0]) return null;
  const gap = gaps ? Math.min(MARK_GAP[1], room / gaps) : 0;
  return at.map((_, i) => end - (gaps - i) * gap);
}

/** The lines of an expert's card: each lights up as it is said, with its own picture above. */
export function paintExpertSteps(
  c: Canvas, b: Brushes, glass: Glass, config: MotionTemplateConfig, p: number,
  options: { violet: string; blue: string; titleAbove: boolean; durationMs?: number },
): void {
  const props = config.props ?? config;
  const items = props.items ?? [];
  if (!items.length) return;
  const { violet, blue } = options;
  const { linear, radial, box, oval, stroke, line, glow, star } = b;
  const heading = props.title ? 1 : 0;
  const clock = motionClock(config, items.length + heading, options.durationMs);
  const at = clock.at.slice(heading);
  const count = items.length;
  const markOf = (i: number) => props.rowMarks ? props.rowMarks[i] ?? ""
    : props.listStyle === "steps" ? String(i + 1 + (props.stepOffset ?? 0)) : "";
  const numbered = (i: number) => /^\d/u.test(markOf(i));
  // A number stays a number: a tick on every row would say that all of it is done.
  const marks = clock.spoken && (isFirstLookText() || !items.some((_, i) => numbered(i))) ? closingMarks(at, clock.total, items[count - 1]) : null;
  const t = marks ? Math.min(p * clock.total, clock.total - STILL) : p * clock.total;
  const marked = (i: number) => marks ? clamp((t - marks[i]) / .34) : 0;
  // A step without a number is ticked when the next one starts, the last one once it was heard.
  const ticked = (i: number) => clamp((t - (i + 1 < count ? at[i + 1]
    : Math.max(at[i] + .3, Math.min(clock.total - STILL - .3, marks ? marks[i] : at[i] + .3 + .085 * items[i].length)))) / .3);
  const closed = marks ? ease(t, marks[count - 1], LAST_MARK) : 0;
  const current = Math.max(0, at.findLastIndex((start) => t >= start));
  const family = config.brandCi?.fontFamily || "Kanit";
  const font = (size: number) => `700 ${size}px "${family}", "Kanit", "Noto Sans Thai", sans-serif`;

  const headed = heading > 0 || options.titleAbove;
  const gap = count > 4 ? 10 : 13;
  let rowH = count <= 2 ? 104 : count === 3 ? 94 : count === 4 ? 80 : count === 5 ? 66 : 56;
  let panelH = (count <= 2 ? 330 : count === 3 ? 290 : count === 4 ? 240 : 200) - (headed ? 36 : 0);
  let top = headed ? 262 : 0;
  if (props.captionBelow) {
    // Everything ends above the usual line of the captions.
    const room = CAPTION_LINE - (top || 112) - 18 - (count - 1) * gap;
    rowH = Math.min(rowH, (room - (headed ? 140 : 200)) / count);
    panelH = Math.min(panelH, room - count * rowH);
  }
  const rowR = Math.min(25, rowH * .31), textX = 42 + 24 + 2 * rowR + 18;
  const kinds = items.map((text) => stepPicture(text));
  const own = items.map((text, i) => withoutOwnMark(text, markOf(i)));
  const roomOf = (i: number) => (kinds[i] ? 420 : 476) - textX;
  let set = own.map((text, i) => wrapped(c, text, roomOf(i), font, rowH > 90 ? 38 : rowH > 70 ? 34 : 28));
  let heights = items.map(() => rowH);
  if (set.some((row) => row.size < READABLE)) {
    // Long rows get the height they need, and the picture what is left of the card.
    const most = (props.captionBelow ? CAPTION_LINE : 880) - (top || 112) - (count - 1) * gap;
    for (const [size, picture] of [[32, 130], [30, 130], [28, 130], [32, 0], [30, 0], [28, 0], [READABLE, 0], [25, 0], [23, 0], [21, 0]]) {
      const wide = (text: string) => { c.font = font(size); return c.measureText(text).width; };
      const broken = own.map((text, i) => breakLines(text, wide, { width: roomOf(i), height: 4 * size * LEADING, max: size, lines: 4, leading: LEADING }));
      const letters = Math.min(...broken.map((row) => row.size));
      if (letters < Math.min(size, READABLE)) continue;
      const next = broken.map(({ lines }) => ({ size: letters, lines }));
      const tall = next.map((row) => Math.max(2 * rowR + 14, row.lines.length * letters * LEADING + 22));
      const left = most - tall.reduce((sum, h) => sum + h, 0) - 18;
      if (left < (picture || -18)) continue;
      [set, heights] = [next, tall];
      panelH = picture ? Math.min(panelH, left) : 0;
      break;
    }
  }
  const above = panelH ? panelH + 18 : 0;
  const ys = heights.map((_, i) => above + heights.slice(0, i).reduce((sum, h) => sum + h + gap, 0));
  const high = above + heights.reduce((sum, h) => sum + h, 0) + (count - 1) * gap;
  if (!headed) top = props.captionBelow ? 112 + (CAPTION_LINE - 112 - high) / 2 : Math.max(120, 474 - high / 2);
  const open = ease(t, 0, .5);

  c.save();
  if (!panelH) c.globalAlpha = 0;
  c.translate(0, 24 * (1 - open));
  glass(42, top, 456, panelH, 35, .16);
  const cy = top + panelH / 2, size = panelH / 300;
  glow(236, cy, 194, panelH * .52, violet + "69");
  glow(307, cy, 136, panelH * .45, blue + "45");
  for (const side of [-1, 1]) for (let i = 0; i < 12; i++) {
    const pulse = Math.sin(i * 1.9 + 3.4 * t + side) ** 2;
    const h = 3 + open * (6 + 34 * pulse * (1 - .7 * closed)) * Math.sin((i + 1) * Math.PI / 13);
    box(270 + side * (112 * size + 10 + i * 8) - 2, cy - h, 4, h * 2, 2, side < 0 ? "#bfafff" : "#8eeaff");
  }
  c.translate(270, cy);
  c.scale(size * (.85 + .15 * open), size * (.85 + .15 * open));
  for (let i = 0; i < 84; i++) {
    const a = i * turn / 84, r = i % 7 === 0 ? 121 : 116;
    if (Math.abs(Math.sin(a)) < .39) continue;
    line("#cad9ff90", 1, Math.cos(a) * 111, Math.sin(a) * 111, Math.cos(a) * r, Math.sin(a) * r);
  }
  oval(0, 0, 99, 99, radial(0, -33, 133, "#383771", "#171c46ee", "#202858c0"));
  stroke(linear(-98, -38, 97, 25, violet, "#c2cfff", blue), 8);
  // The light goes round once for the whole list, a stop at every step.
  const reached = (current + ease(t, at[current], .6)) / count;
  const glint = -.25 * turn + turn * reached;
  glow(99 * Math.cos(glint), 99 * Math.sin(glint), 30, 30, "#bbffffc9");
  star(99 * Math.cos(glint), 99 * Math.sin(glint), 11, "#ffffff");
  const picture = (i: number, scale: number, alpha: number, kind = stepPicture(items[i])) => {
    if (alpha <= 0) return;
    const ink = linear(-46, -46, 46, 48, "#b8a0ff", "#f7fbff", "#74deff");
    c.save();
    c.globalAlpha *= alpha;
    c.scale(1.28 * scale, 1.28 * scale);
    if (kind || markOf(i) && !numbered(i)) paintPicture(c, b, kind ?? "check", ink, 5, t, currencySign(items[i], items));
    // Words that name no picture get the star of their row: it says nothing.
    else if (!numbered(i)) star(0, 0, 50 + 4 * Math.sin(t * 2.2), ink);
    else {
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = '800 88px "Kanit", "Noto Sans Thai", sans-serif';
      c.fillStyle = ink;
      c.fillText(markOf(i), 0, 6);
    }
    c.restore();
  };
  const change = current ? clamp((t - at[current]) / .32) : 1;
  if (change < 1) picture(current - 1, 1 - .25 * change, 1 - change * 2);
  picture(current, .72 + .28 * (1 - (1 - change) ** 3), clamp(change * 1.6) * clamp(1 - closed * 2));
  picture(current, .8 + .2 * closed, clamp(closed * 2 - 1), "summary");
  c.restore();

  const early = clock.spoken ? readableEarly(items, (i) => Boolean(markOf(i)), at[0]) : count;
  items.forEach((text, i) => {
    const rowH = heights[i];
    const lit = i === 0 && early && !(clock.spoken && !heading && startsLate(at[0])) ? 1 : ease(t, at[i], .34);
    // At the end the light goes over the lines once more and stays on none of them.
    const mark = marked(i);
    const active = Math.max(i === current ? lit * (1 - marked(0)) : 0, .8 * Math.sin(Math.PI * mark));
    // A price or a result comes with its whole row when it is said, never as an empty one before.
    const enter = i < early ? ease(t, .035 * i, .36) : ease(t, at[i] - .2, .34);
    if (!enter) return;
    const y = top + ys[i] + 26 * (1 - enter);
    const middle = y + rowH / 2;
    c.save();
    c.globalAlpha *= enter;
    glass(42, y, 456, rowH, Math.min(26, rowH * .3), active);
    if (active > 0) {
      c.save();
      c.globalAlpha *= active;
      box(42, y, 456, rowH, Math.min(26, rowH * .3), linear(42, y, 498, y, violet + "66", blue + "38"));
      stroke(linear(42, y, 498, y, "#d7c8ff", "#8eeaff"), 2.6);
      c.restore();
    }
    // Still to come: there to be read, but quiet.
    c.globalAlpha *= .46 + .54 * lit;
    const r = rowR, left = 42 + 24 + r;
    if (markOf(i)) {
      oval(left, middle, r, r, "#151b43");
      stroke("#aab4ff", 2);
      if (lit > 0) {
        c.save();
        c.globalAlpha *= lit;
        oval(left, middle, r, r, linear(left - r, middle - r, left + r, middle + r, "#c9b6ff", "#8fd9ff"));
        c.restore();
      }
      if (numbered(i)) {
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.font = `800 ${Math.round(r * 1.22)}px "Kanit", "Noto Sans Thai", sans-serif`;
        c.fillStyle = lit > .5 ? "#10143a" : "#dfe4ff";
        c.save();
        c.globalAlpha *= clamp(1 - mark * 3.4);
        c.fillText(markOf(i), left, middle + 2);
        c.restore();
      }
      const drawn = numbered(i) ? clamp((mark - .32) / .6) : ticked(i);
      if (drawn > 0) {
        const short = Math.min(1, drawn / .35), long = clamp((drawn - .35) / .65);
        const x = left - r * .46, y = middle + r * .04, ax = r * .34, ay = r * .36, bx = r * .62, by = -r * .74;
        if (long) line("#10143a", r * .2, x, y, x + ax, y + ay, x + ax + bx * long, y + ay + by * long);
        else line("#10143a", r * .2, x, y, x + ax * short, y + ay * short);
      }
    } else star(left, middle, r * (.62 + .2 * Math.sin(Math.PI * mark)), lit > .5 ? "#a9e8ff" : "#8f9ae0");
    const kind = kinds[i];
    if (kind) {
      c.save();
      c.translate(456, middle);
      const small = Math.min(rowH, 104) / 190;
      c.scale(small, small);
      paintPicture(c, b, kind, "#cfe6ff", 6.4, 0, currencySign(text, items));
      c.restore();
    }
    const { size: letters, lines } = set[i];
    c.textAlign = "left";
    c.textBaseline = "alphabetic";
    c.font = font(letters);
    c.fillStyle = "#ffffff";
    lines.forEach((words, row) => c.fillText(words, textX, middle + letters * .34 + (row - (lines.length - 1) / 2) * letters * LEADING));
    c.restore();
  });
}
