import { isFirstLookText } from "../lib/look";
import type { MotionTemplateConfig } from "../lib/motion-broll-catalog";
import { motionQuantities } from "../lib/motion-text";
import { lineCuts } from "../lib/phrase-breaks";
import { currencySign, spokenMoney } from "../lib/spoken-price";
import { saidLead } from "../lib/chat-voices";
import { TURNED_WIDTH_OF_LINE } from "../lib/caption-holds";
import { cardCutBoundaries } from "../lib/tts-timing";
import { motionClock } from "./motion-reveal";
import { pictureWords } from "./picture-words";

type Paint = string | CanvasGradient;
type Context = CanvasRenderingContext2D;
const white = "#f8fcff";
const ink = "#071625";
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const ease = (n: number) => 1 - (1 - clamp(n)) ** 3;
const pop = (n: number) => 1 + 2.5 * (clamp(n) - 1) ** 3 + 1.5 * (clamp(n) - 1) ** 2;
const compact = (s: string) => s.replace(/\s+/gu, "");

function mix(a: string, b: string, ratio: number) {
  return "#" + [1, 3, 5].map(i => {
    const x = parseInt(a.slice(i, i + 2), 16);
    const y = parseInt(b.slice(i, i + 2), 16);
    return Math.round(x + (y - x) * ratio).toString(16).padStart(2, "0");
  }).join("");
}

/** Complete messages of the card, each with the position of its first authored item. */
function chatRows(items: readonly string[] | undefined, script: boolean) {
  const rows: { text: string; index: number }[] = [];
  for (const [index, raw] of (items ?? []).entries()) {
    const text = raw.trim();
    if (!text || rows.some(row => compact(row.text) === compact(text))) continue;
    const last = rows.at(-1)?.text;
    if (last && (/[0-9๐-๙]$/u.test(last) && /^(?:ชุด|รายการ|บาท|คน|ชิ้น|วัน|ครั้ง|กล่อง|เล่ม|ห้อง|%)/u.test(text)
      || /^(?:และ|แล้ว|หรือ|จากนั้น|ถ้า|แต่|ไม่เกิน|อย่างน้อย|ปี)$/u.test(last)
      || (script && /(?:พิมพ์คำว่า|คำว่า|อีก|เพิ่ม|จำนวน)$/u.test(last))
      || (script && /^ใต้คลิป/u.test(text)))) {
      rows[rows.length - 1].text += " " + text;
    } else rows.push({ text, index });
  }
  return rows;
}

type NoticeKind = "money" | "parcel" | "rating" | "order" | "person" | "heart" | "calendar" | "chat" | "bell";
const NOTICE_KINDS: [NoticeKind, RegExp][] = [
  ["rating", /(?:[0-9๐-๙]|หนึ่ง|สอง|สาม|สี่|ห้า|ให้|กี่|ติด|ได้)\s*ดาว(?!น์|เทียม|เคราะห์|โหลด)|ดาวเต็ม|รีวิว|คะแนน/u],
  ["parcel", /พัสดุ|จัดส่ง|ขนส่ง|ส่ง(?:ของ|สินค้า|กล่อง|แล้ว|ถึง|ฟรี)|(?:ของ|สินค้า|กล่อง)(?:มา)?(?:ถึง|ส่ง)|แพ็[กค]/u],
  ["money", /บาท|฿|ยอด(?:เงิน|เข้า|ขาย|โอน|รับ|รวม)|เงิน(?:เข้า|โอน)|โอน(?:เงิน|แล้ว|เข้า)|รายได้|กำไร|ชำระ|จ่าย(?:เงิน|แล้ว)/u],
  ["order", /ออ(?:ร์)?เดอร์|คำสั่งซื้อ|สั่ง(?:ซื้อ|เพิ่ม|แล้ว)|ตะกร้า|\border\b/iu],
  ["calendar", /(?<!ตลาด)นัด(?!เดียว)|จอง(?!เวร|หอง)|คิว(?!อาร์|บิก|ท์|ต์|\s*r)|ตาราง(?!เมตร|วา|นิ้ว|กิโล|ฟุต)/iu],
  ["heart", /ไล[กค]์|ถูกใจ|กดใจ|หัวใจ/u],
  ["person", /ผู้ติดตาม|คนติดตาม|สมาชิก|ลูกค้าใหม่|คนใหม่/u],
  ["chat", /ข้อความ|แช[ตท]|คอมเมน|ความเห็น|ทัก|ตอบ|ถาม|\b(?:dm|line|chat|inbox)\b/iu],
];

/** Money that has come in. A price, and a question about one, bring none. */
const PAID_IN = /โอน(?=เงิน|แล้ว|เข้า|มา|มัดจำ|ค่า|\s|$|\d)|มัดจำแล้ว|เงิน(?:เดือน|โอน)?(?:เข้า|ออก)|เข้าบัญชี|ยอด(?:โอน|เข้า|ขาย|รับ)|(?:ชำระ|จ่าย)(?:เงิน|มัดจำ)?(?:แล้ว|เข้ามา|มาแล้ว)|ได้รับ(?:เงิน|ยอด|ค่า)|รายได้|กำไร/u;
/** A warning, a fraud and sales that fall tell of money too, but none of it has come in. */
const NOT_PAID_IN = /รอ(?:โอน|ชำระ|จ่าย)|ถาม|โอนคืน|อย่า|ห้าม|หลอก|โกง|มิจฉา|ขาดทุน|(?:ยอด|รายได้|กำไร).{0,12}?(?:ตก|ลด|หาย|หด|ร่วง|น้อยลง)/u;
export const chatPaidIn = (text: string): boolean => PAID_IN.test(pictureWords(text)) && !DOUBTFUL.test(text) && !NOT_PAID_IN.test(text);

/** The picture of a notice follows what the notice says, never its position. */
export function chatNoticeKind(text: string): NoticeKind {
  const named = pictureWords(text);
  const asksPrice = !isFirstLookText() && /ถาม|ขอ(?:ราคา|ใบเสนอ)/u.test(named) && !PAID_IN.test(named);
  return NOTICE_KINDS.find(([kind, words]) => !(asksPrice && kind === "money") && (words.test(named) || kind === "money" && spokenMoney(text).length > 0))?.[0] ?? "bell";
}

const STAR_WORDS: Record<string, number> = { หนึ่ง: 1, สอง: 2, สาม: 3, สี่: 4, ห้า: 5 };
/**
 * Stars that a whole statement gives, 0 when it gives none. A quoted example,
 * condition, question or negation must not light up a rating.
 */
export function chatStars(text: string): number {
  const given = text.trim().match(/^(?:(?:ลูกค้า|ผู้ซื้อ|คนซื้อ|ผู้ใช้)(?:ให้(?:คะแนน)?|รีวิว)|ได้(?:รับ)?(?:รีวิว|คะแนน)?|(?:รีวิว|คะแนน)(?:รีวิว|เฉลี่ย|รวม)*)\s*([0-5๐-๕](?:\.[0-9๐-๙])?|หนึ่ง|สอง|สาม|สี่|ห้า)\s*ดาว(?:เต็ม|แล้ว|เลย|ด้วย)*(?:ค่ะ|ครับ|นะคะ|นะครับ)?[.!。]?$/u)?.[1];
  if (!given) return 0;
  const value = STAR_WORDS[given] ?? Number(given.replace(/[๐-๙]/gu, d => String("๐๑๒๓๔๕๖๗๘๙".indexOf(d))));
  return value >= 1 && value <= 5 ? value : 0;
}

/** A trailing amount is the news of its notice, so it can be set large under its label. */
function noticeValue(text: string): [string, string] {
  const last = [...motionQuantities(text)].at(-1), money = spokenMoney(text).at(-1);
  const cut = last && last.index! + last[0].length === text.length ? last.index! : money && money.index + money.text.length === text.length ? money.index : 0;
  const label = text.slice(0, cut).trim();
  const value = text.slice(cut).trim();
  return label && value.length <= 13 && /^[+−-]?[฿$€£¥]?[0-9๐-๙]/u.test(value) ? [label, value] : [text, ""];
}

const TOKENS = new Set<NoticeKind>(["money", "parcel", "rating", "heart"]);
/** A question, a problem or something still missing is no moment for a cheerful sticker. */
const DOUBTFUL = /ไม่|ยัง|หาย|พัง|เสีย|แตก|ผิด|ช้า|ร้องเรียน|คืน(?:เงิน|ของ)|[?？]|ไหม|มั้ย|หรือเปล่า|รึ|เมื่อไ|ทำไม|กี่|เท่าไ/u;

const warmMessage = (text: string) => /ขอบคุณ|ขอบใจ|ประทับใจ|ดีใจ|ชอบ|น่ารัก|ถูกใจ|ยินดี|รักเลย|thank/iu.test(text)
  && !/ไม่(?:ค่อย)?(?:ชอบ|ถูกใจ|ประทับใจ)/u.test(text);

const ASKING = /[?？]|(?:ไหม|มั้ย|หรือเปล่า|หรือยัง|รึยัง|เท่าไ(?:ร|หร่)|เมื่อไ(?:ร|หร่)|ที่ไหน|ยังไง|อย่างไร|กี่\S{1,8}|(?<!นะ|น่ะ|ล่ะ)คะ)\s*(?:คะ|ครับ|นะคะ|นะครับ|บ้าง|ดี)?\s*$/u;
const REPLYING = /^(?:ได้(?:เลย|ค่ะ|ครับ|สิ|แน่นอน)|โอเค|ยินดี|ด้วยความยินดี|รับทราบ|จัดให้|(?:รอ)?สักครู่|มี(?:ค่ะ|ครับ|พร้อมส่ง)|ใช่(?:ค่ะ|ครับ|แล้ว)|ไม่เป็นไร|เดี๋ยว(?:เช็[กค]|ดู|จัด)|ขอโทษ|ขออภัย)/u;
/** "ครูคะ" gets somebody's attention and asks nothing: the same person goes on, unless the next words answer the call. */
const CALLS = /^(?:คุณ)?(?:ครู|อาจารย์|พี่|แม่|พ่อ|หมอ|ป้า|ลุง|น้า|น้อง|ยาย|ตา|แอดมิน|ร้าน|เจ๊|เฮีย|คุณ[ก-๎]{0,8})(?:คะ|ครับ|ขา|จ๋า)$/u;
const HEARS = /^(?:ว่า(?:ไง|ยังไง|อย่างไร)|จ้า|จ๋า|ค่ะ|คะ|ครับ|มีอะไร|อะไร|เชิญ|สวัสดี)/u;
const VOICES: [RegExp, RegExp] = [
  /^(?:(?:วัน|ตอน|พอ|แล้ว|เช้า|เย็น|คืน|ต่อมา|จากนั้น)[ก-๎]{0,8}?)?(?:ลูกค้า|ผู้ซื้อ|คนซื้อ|คนถาม)\s*(?:(?:ส่ง[ก-๎]{0,8}?มา)?(?:ถาม|ตอบ|บอก|ทัก|พิมพ์)(?:มา|ต่อ|กลับ|เพิ่ม|อีก)*(?:ว่า)?|ว่า|[:：])/u,
  /^(?:ร้าน(?:ค้า|เรา)?|แม่ค้า|พ่อค้า|แอดมิน|ทีมงาน|เรา)\s*(?:(?:ถาม|ตอบ|บอก|ทัก|พิมพ์)(?:มา|ต่อ|กลับ|เพิ่ม|อีก|ไป)*(?:ว่า)?|ว่า|[:：])/u,
];
/**
 * Who says each message: false for the customer, or the person who opens the chat, true for
 * the other one. A message changes sides only when its words show a new speaker: a named speaker,
 * the other polite particle, an answer to a question or to a request.
 */
export function chatSides(texts: readonly string[]): boolean[] {
  const male = [undefined, undefined] as (boolean | undefined)[];
  const speakers = texts.map(text => VOICES.findIndex(voice => voice.test(text)));
  // A clip has many of these cards: the shop stays on its side, also when it speaks first.
  let side = speakers.some(voice => voice >= 0) && /^เดี๋ยว.*ให้/u.test(texts[0]) ? 1 : 0;
  let asker: number | null = null;
  return texts.map((text, i) => {
    const before = texts[i - 1];
    const named = speakers[i];
    const gender = /ครับ|(?<!เ)ผม(?!ร่วง|หงอก|สวย|เสีย|แห้ง)/u.test(text) ? true : /ค่ะ|(?:^|[^ก-๙])หนู|คะ(?:\s|$|[?？])/u.test(text) ? false : undefined;
    if (named >= 0) {
      side = named;
    } else if (before !== undefined) {
      const other = 1 - side;
      if (gender !== undefined && male[side] !== undefined && male[side] !== gender) side = other;
      else if (ASKING.test(before) && (CALLS.test(before.trim()) ? HEARS.test(text) : !ASKING.test(text))) side = other;
      else if (REPLYING.test(text) && !REPLYING.test(before)) side = other;
      // Whoever asked goes on asking, and thanks for the answer.
      else if (asker !== null && asker !== side && (ASKING.test(text) || /^(?:งั้น|(?:ขอบคุณ|ขอบใจ)(?!ที่(?:สั่ง|อุดหนุน|ซื้อ|ใช้)|ลูกค้า))/u.test(text))) side = asker;
    }
    if (gender !== undefined) male[side] ??= gender;
    if (ASKING.test(text)) asker = side;
    return side === 1;
  });
}

// A script subtitle is often the entire transcript repeated under its constituent
// messages. Keep the reported-speech context even when the clip owns the header.
function chatCopy(config: MotionTemplateConfig) {
  const props = config.props ?? config;
  const script = props.copySource === "script";
  const rows = chatRows(props.items, script).map(row => row.text);
  const body = compact(rows.join(""));
  let title = props.title?.trim() ?? "";
  let subtitle = props.subtitle?.trim() ?? "";
  if (body.includes(compact(title))) title = "";
  const copy = compact(title) + body;
  if (copy.includes(compact(subtitle)) || (body && compact(subtitle).includes(body))
      || (script && rows.some(row => compact(subtitle).includes(compact(row))))) subtitle = "";
  if (!rows.length && subtitle) {
    rows.push(subtitle);
    subtitle = "";
  }
  const notice = config.templateId === "chat.notification-stack";
  const shortChat = !notice && !title && !subtitle && rows.length === 3 && rows.every(row => row.length <= 24);
  // Promote an entire stated amount, never an extracted badge or a computed
  // total. Keep the label before its value so the spoken order is unchanged.
  const amount = notice && !title && !subtitle && rows[0]?.match(
    /^(ยอด(?:เงิน)?(?:เข้า|ขาย|รวม|โอน|รับ)(?:วันนี้|เมื่อวาน|เดือนนี้|สัปดาห์นี้)?|รายได้(?:วันนี้|เดือนนี้)?)\s*([+−-]?[0-9๐-๙]+(?:,[0-9๐-๙]{3})*(?:\.[0-9๐-๙]+)?\s*บาท)$/u,
  );
  if (amount) {
    title = amount[1];
    rows.shift();
  } else if (!shortChat && !title && rows.length > 2 && rows[0].length <= 32) title = rows.shift()!;

  // Positive grammar for the whole statement. A quoted example, condition,
  // question, negation or conflicting transcript must not light up a rating.
  const fiveStars = notice && !subtitle && (!title || !!amount) && rows.length === 1
    && /^(?:ลูกค้า(?:ให้(?:คะแนน)?|รีวิว)|ได้(?:รับ)?(?:คะแนน)?|คะแนนรีวิว)\s*[5๕]\s*ดาว[.!。]?$/u.test(rows[0])
    && (!props.subtitle || compact(props.subtitle) === body);
  return { script, rows, title, subtitle, shortChat, amount: amount ? amount[2] : "", fiveStars };
}

// Balance complete phrases. Use the caption dictionary for particularly long
// phrases, keeping signs, decimal separators, bounds and classifiers together.
function wrap(ctx: Context, text: string, maxWidth: number) {
  const width = (s: string) => ctx.measureText(s).width;
  if (!text || width(text) <= maxWidth) return text ? [text] : [];
  const quantities = [...motionQuantities(text), ...spokenMoney(text).map(({ text: amount, index }) => ({ 0: amount, index })),
    ...text.matchAll(/[+−-]?[฿$]?[0-9๐-๙]+(?:[.,][0-9๐-๙]+)*(?:\s*(?:ชุด|รายการ|กล่อง|ครั้ง|บาท|ชิ้น|%))?/gu)];
  const loans = [...text.matchAll(/แช[ตท]|แพ[็]?[กค]|คอมเม[น้]*[ทต]?์?|เม้นท?์?|อินบ็อกซ์/gu)];
  const safe = (cut: number) => !loans.some(q => cut > q.index! && cut < q.index! + q[0].length) && !quantities.some(q => cut > q.index! && cut < q.index! + q[0].length)
    && !(text.slice(0, cut).endsWith("ราย") && text.slice(cut).startsWith("ละเอียด"));
  const breaks = lineCuts(text).filter(({ index }) => safe(index));
  const cuts = [0, ...breaks.map(({ index }) => index), text.length];
  const cost = cuts.map(() => Infinity);
  const next = cuts.map(() => cuts.length - 1);
  cost[cost.length - 1] = 0;
  for (let i = cuts.length - 2; i >= 0; i--) {
    for (let j = i + 1; j < cuts.length; j++) {
      const line = text.slice(cuts[i], cuts[j]).trim();
      if (!line) continue;
      const ratio = width(line) / maxWidth;
      if (ratio > 1 && j > i + 1) break;
      const penalty = breaks[j - 1]?.cost ?? 0;
      const score = cost[j] + 1 + (1 - ratio) ** 2 + penalty + 50 * Math.max(0, ratio - 1);
      if (score < cost[i]) {
        next[i] = j;
        cost[i] = score;
      }
    }
  }
  const lines: string[] = [];
  for (let i = 0; i < cuts.length - 1; i = next[i]) lines.push(text.slice(cuts[i], cuts[next[i]]).trim());
  return lines;
}

/** How much the worst line end parts what belongs together, as in `lineCuts`. */
function tornBy(text: string, lines: readonly string[]) {
  const costs = new Map(lineCuts(text).map(({ index, cost }) => [index, cost]));
  let from = 0;
  return Math.max(0, ...lines.map((line, i) => {
    from = text.indexOf(line, from);
    const cost = i ? costs.get(from) ?? 0 : 0;
    from += line.length;
    return cost;
  }));
}

export function paintStudyChat(ctx: Context, config: MotionTemplateConfig, p: number, suppress: boolean, durationMs?: number): void {
  const notice = config.templateId === "chat.notification-stack";
  const { script, title, subtitle, rows, shortChat, amount, fiveStars } = chatCopy(config);
  const brand = config.brandCi;
  const primary = brand?.primaryColor ?? "#10b981";
  const accent = brand?.accentColor ?? "#38bdf8";
  const base = mix(brand?.backgroundColor ?? "#0b1120", notice ? "#000323" : "#000f12", .76);
  const mint = primary.toLowerCase() === "#10b981" ? "#4bf5bd" : mix(primary, white, .55);
  const blue = accent.toLowerCase() === "#38bdf8" ? "#2947ec" : mix(accent, "#071446", .32);
  const family = "'" + (brand?.fontFamily || "Kanit").replace(/['\\]/g, "") + "', Kanit, 'Noto Sans Thai', sans-serif";
  const time = p * 5;
  const density = ctx.canvas?.width / 540 || 1;
  ctx.save();
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.textBaseline = "alphabetic";
  const font = (size: number, weight = 600) => { ctx.font = weight + " " + size + "px " + family; };
  const measure = (s: string) => ctx.measureText(s).width;
  const at = (x: number, y: number, scale = 1, angle = 0) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
  };
  const shadow = (blur = 0, offset = 0, color = "#00000060") => {
    ctx.shadowColor = blur ? color : "transparent";
    ctx.shadowBlur = blur * density;
    ctx.shadowOffsetY = offset * density;
  };
  const gradient = (x: number, y: number, u: number, v: number, ...colors: string[]) => {
    const g = ctx.createLinearGradient(x, y, u, v);
    colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
    return g;
  };
  const glow = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, color.slice(0, 7) + "00");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const paint = (fill: Paint | null, border?: Paint, width = 1) => {
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (border) { ctx.lineWidth = width; ctx.strokeStyle = border; ctx.stroke(); }
  };
  const dot = (x: number, y: number, r: number, fill: Paint | null, border?: Paint, width?: number) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    paint(fill, border, width);
  };
  const box = (x: number, y: number, w: number, h: number, r: number | number[], fill: Paint, border?: Paint, width?: number) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    paint(fill, border, width);
  };
  const path = (d: string, fill: Paint | null, stroke?: Paint, width = 1) => {
    // The server's text-only verification context has no DOM Path2D.
    if (typeof Path2D === "undefined") return;
    const shape = new Path2D(d);
    if (fill) { ctx.fillStyle = fill; ctx.fill(shape); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(shape); }
  };
  const heart = (x: number, y: number, r: number, color: Paint) => {
    at(x, y, r / 30);
    path("M0 25 C-6 21 -32 4 -30 -12 C-28 -30 -9 -31 0 -18 C12 -32 30 -29 30 -11 C30 5 7 20 0 25Z", color);
    ctx.restore();
  };
  const sparkle = (x: number, y: number, r: number, color: Paint) => {
    at(x, y, r);
    path("M0 -1 Q.1 -.1 .82 0 Q.1 .1 0 1 Q-.1 .1 -.82 0 Q-.1 -.1 0 -1", color);
    ctx.restore();
  };

  // The two studies have different silhouettes even without a headline.
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 540, 960);
  const drift = Math.sin(time * 1.2);
  glow(notice ? 420 : 115, 196 + 30 * drift, 448, notice ? blue + "a8" : primary + "77");
  glow(notice ? 43 : 495, 563 + 55 * drift, 383, notice ? mix(blue, "#003290", .55) + "bf" : accent + "46");
  glow(notice ? 486 : 222, 926 - 22 * drift, 298, mix(blue, notice ? "#7924de" : "#10375d", .68) + "87");
  for (const side of [0, 1]) {
    at(side * 540, side ? 853 : 240, 1, side * Math.PI);
    const thread = gradient(-20, 0, 349, 105, accent + "58", accent + "21", accent + "00");
    if (notice) {
      for (let i = 0; i < 39; i++) {
        const y = i * 4 + 20 * drift;
        ctx.beginPath();
        ctx.moveTo(-150, y - 175);
        ctx.bezierCurveTo(155 + 30 * drift, y - 200, 15, y + 191 - i * 4, 387, y + 192 - i * 7);
        paint(null, thread, i === 0 ? 2 : .8);
      }
    } else {
      for (let i = 0; i < 3; i++) dot(-145, 97, 283 + 44 * i + 14 * drift, null, mint + "25", 1.3);
    }
    ctx.restore();
  }
  for (let i = 1; i <= 47; i++) dot(i * 137 % 540, (i * i * 43 - 13 * time + 960) % 960, .6 + (i % 5) * .29, "#cef8ff40");

  function bell(rings: readonly number[]) {
    let angle = .13 + .045 * Math.sin(time * 3);
    for (const t of rings) {
      if (t > 0) angle += .24 * Math.sin(t * 21) * Math.exp(-4.6 * t);
    }
    glow(0, 0, 138, accent + "66");
    for (const sign of [-1, 1]) {
      at(0, 0, 1 + .06 * Math.cos(time * 7));
      ctx.scale(sign, 1);
      path("M65 -31 Q83 -14 76 12 M79 -46 Q104 -23 96 9", null, "#bde6ffce", 4);
      ctx.restore();
    }
    at(0, -44, 1, angle);
    ctx.translate(0, 44);
    const silver = gradient(-50, -24, 45, 32, "#83bcff", white, "#d4eaff", "#8faeff", blue, "#95eeff");
    dot(0, -44, 12, silver);
    dot(-6 * angle, 35, 17, gradient(-9, 23, 10, 49, "#162953", "#7fb7ff", "#bde7ff"));
    shadow(14, 9);
    path("M0 -43 C-24 -43 -40 -24 -40 -3 Q-40 15 -53 23 Q-62 34 -44 35 H44 Q61 34 53 23 Q40 14 40 -3 C40 -26 25 -43 0 -43", silver, "#e1f7ffca", 1.4);
    shadow();
    path("M-31 -4 Q-29 -28 -10 -33 M-43 29 H45", null, "#ffffff99", 3);
    ctx.restore();
    at(45, -41, 1 + .09 * Math.cos(time * 6));
    dot(0, 0, 21, gradient(-9, -18, 8, 20, white, mint, primary), white);
    sparkle(0, 0, 14, ink);
    ctx.restore();
  }

  function heroBubble(calm = false) {
    const beat = calm ? .3 : 1;
    at(-3, 0, 1.04, -.115 + .038 * beat * Math.sin(2.6 * time) - .38 * (1 - ease(p / .13)));
    glow(0, 0, 147, mint + (calm ? "40" : "78"));
    const body = "M-70 -15 Q-70 -53 -31 -54 H33 Q70 -54 70 -15 V5 Q70 43 33 43 L-10 43 Q-19 59 -42 65 Q-48 66 -46 59 L-43 42 Q-70 36 -70 7Z";
    at(1, 7);
    shadow(24, 9);
    path(body, mix(primary, ink, .46));
    ctx.restore();
    path(body, gradient(-35, -55, 20, 58, "#cafff9", mint, primary, mix(primary, ink, .45)), "#afffeab5", 1.4);
    path("M-60 -19 Q-58 -46 -29 -46 L11 -46 M60 -4 Q60 31 35 34", null, "#ecfffcc0", 4);
    shadow(4, 4);
    heart(0, -4, 30 + 3 * beat * Math.cos(4 * time), gradient(0, -29, 0, 29, "#ffffff", white, "#bcf4ed"));
    ctx.restore();
    at(61, 18 + 7 * beat * Math.sin(time * 2 + .7), .82 + .21 * pop((p - .04) / .1), .2);
    shadow(10, 5);
    dot(0, 0, 27, gradient(-5, -28, 4, 27, "#ffbca9", "#ff5b73", "#d21749"), "#ffbdb98a");
    shadow();
    heart(0, 0, 14, white);
    ctx.restore();
    sparkle(-104, -15, 14 + 5 * Math.cos(time * 3), mint);
    sparkle(84, -57, 10 + 3 * Math.sin(time * 3), white);
    sparkle(-82, 45, 6 + 3 * Math.cos(time * 3), white);
  }

  // Anonymous illustrated avatars. No profile data or presence indicators.
  function avatar(right: boolean, y: number, scale: number) {
    at(right ? 47 : -47, y, scale, right ? .12 : -.12);
    const coat = right ? "#edeaff" : "#ffc472";
    shadow(9, 5);
    dot(0, 0, 33, ink, "#c6fff4aa", 1.4);
    shadow();
    dot(0, 0, 30, gradient(-10, -30, 15, 30, right ? accent : mint, right ? blue : primary));
    ctx.clip();
    if (right) {
      for (const sign of [-1, 1]) {
        at(sign * 12, -11, 1, sign * .35);
        box(-7, -17, 14, 29, 7, coat);
        box(-3, -13, 6, 22, 3, "#ecabb6");
        ctx.restore();
      }
    } else {
      path("M-23 0 L-22 -19 Q-21 -23 -17 -20 L-6 -12 H6 L17 -20 Q21 -23 22 -19 L23 0Z", coat);
      path("M-19 -5 L-19 -16 L-9 -8 M19 -5 L19 -16 L9 -8", "#d46a50");
    }
    dot(0, 12, 25, gradient(0, -10, 0, 30, coat, "#fffcf0"));
    for (const sign of [-1, 1]) {
      dot(sign * 10, 5, 2.6, ink);
      dot(sign * 15, 10, 3.3, "#ff9f98");
    }
    path("M-5 10 Q-3 14 0 10 Q3 14 5 10", null, ink, 2);
    ctx.restore();
  }

  function icon(index: number, color: string) {
    at(-176, fiveStars ? -33 : 0);
    shadow(14, 6);
    box(-33, -33, 66, 66, 18, gradient(-14, -32, 14, 32, mix(color, white, .55), color, mix(color, ink, .45)), "#ffffff80", 1.2);
    shadow();
    if (fiveStars) {
      path("M-21 0 C-22 -25 20 -25 21 -3 Q23 15 3 15 L-17 20 L-15 10 Q-21 6 -21 0", white);
      heart(0, -1, 11, color);
    } else if (index % 3 === 0) {
      path("M-20 1 L18 -17 Q22 -19 21 -14 L13 19 Q12 22 9 20 L-2 11 L-8 17 L-9 8Z", white);
      path("M-9 8 L13 -10 L-2 11Z", color);
    } else if (index % 3 === 1) {
      path("M-21 0 C-22 -25 20 -25 21 -3 Q23 15 3 15 L-17 20 L-15 10 Q-21 6 -21 0", white);
      for (const x of [-9, 0, 9]) dot(x, -2, 2.7, color);
    } else {
      box(-20, -14, 40, 29, 6, white);
      path("M-19 -10 L-3 1 Q0 3 3 1 L19 -10", null, color, 3);
    }
    ctx.restore();
  }

  function starShape(r: number) {
    ctx.beginPath();
    for (let j = 0; j < 10; j++) {
      const a = j * Math.PI / 5 - Math.PI / 2;
      ctx.lineTo(Math.cos(a) * (j % 2 ? r * .54 : r), Math.sin(a) * (j % 2 ? r * .54 : r));
    }
    ctx.closePath();
  }

  function rating(elapsed: number) {
    for (let i = 0; i < 5; i++) {
      const scale = pop((elapsed - .055 - i * .036) / .095);
      if (scale <= 0) continue;
      at((i - 2) * 71, 35, scale, -.24 * (1 - scale));
      shadow(12, 3, "#ffb51965");
      ctx.beginPath();
      for (let j = 0; j < 10; j++) {
        const a = j * Math.PI / 5 - Math.PI / 2;
        const r = j % 2 ? 14 : 26;
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      paint(gradient(-10, -22, 9, 24, "#fffad4", "#ffdc48", "#ff9f06"), "#ffe283", 2);
      ctx.restore();
    }
  }

  /** The thing itself, about 44 units wide. Kinds without a thing of their own draw nothing. */
  function token(kind: NoticeKind, text = "", others: readonly string[] = []) {
    if (kind === "money") {
      // A two-metal coin like the ten baht piece: an all-gold one reads as Bitcoin.
      const sign = currencySign(text, others);
      dot(0, 0, 21, gradient(-10, -20, 10, 20, "#ffffff", "#dfe6ec", "#98a5b2"), "#ffffff", 1.2);
      dot(0, 0, 15, gradient(-8, -14, 8, 14, "#fff3b8", "#ffd75a", "#eba91f"), "#8d97a2", 1.2);
      if (!sign) {
        // Money without a sign of its own: a plain coin with a raised rim.
        dot(0, 0, 9.4, null, "#b67c12", 1.8);
        dot(0, 0, 3.4, "#b67c12");
        return;
      }
      const baht = sign === "฿";
      font(21, 600);
      ctx.textAlign = "center";
      ctx.fillStyle = "#7a4a05";
      ctx.fillText(baht ? "B" : sign, baht ? .6 : 0, 7.3);
      if (baht) path("M0 -11.5 V11.5", null, "#7a4a05", 2.2);
    } else if (kind === "parcel") {
      path("M0 -21 L22 -11 L0 0 L-22 -11Z", "#fff0d6");
      path("M-22 -11 L0 0 V24 L-22 13Z", "#f7cf97");
      path("M22 -11 L0 0 V24 L22 13Z", "#dda260");
      path("M-13 -15 L9 -5 V5 L15 2 V-8 L-7 -18Z", "#ffffffcf");
      path("M-22 -11 L0 0 L22 -11 M0 0 V24", null, "#7a4312", 1.8);
    } else if (kind === "rating") {
      starShape(22);
      paint(gradient(-8, -18, 8, 20, "#fffad4", "#ffdc48", "#ff9f06"), "#ffe283", 1.6);
    } else if (kind === "heart") {
      heart(0, 1, 21, gradient(0, -20, 0, 20, "#ffb3ae", "#ff4f6e", "#df1f49"));
    }
  }

  /** What a message is about, cut out as the sticker people send right after it. */
  function sticker(kind: NoticeKind, size: number) {
    ctx.save();
    ctx.scale(size / 120, size / 120);
    const face = (y: number, gap: number) => {
      for (const sign of [-1, 1]) {
        dot(sign * gap, y, 4.2, ink);
        dot(sign * gap - 1.2, y - 1.5, 1.4, white);
        dot(sign * (gap + 9), y + 8, 4.6, "#ff8f8a");
      }
      path("M-6 " + (y + 5) + " Q0 " + (y + 14) + " 6 " + (y + 5) + "Z", "#b8383f", ink, 2);
    };
    const parcel = "M-38 -26 H38 Q42 -26 42 -22 V34 Q42 40 36 40 H-36 Q-42 40 -42 34 V-22 Q-42 -26 -38 -26Z";
    const wide = "M-42 -14 L-52 -38 Q-53 -42 -49 -42 H49 Q53 -42 52 -38 L42 -14Z";
    const outline = () => {
      if (kind === "parcel") { path(parcel, white, white, 13); path(wide, white, white, 13); return; }
      if (kind === "heart") { at(0, 0, 1.24); heart(0, 0, 42, white); ctx.restore(); return; }
      if (kind === "rating") { starShape(48); paint(white, white, 17); } else dot(0, 0, 50, white);
    };
    shadow(16, 9);
    outline();
    shadow();
    outline();
    if (kind === "parcel") {
      path(parcel, gradient(0, -26, 0, 40, "#f3bf80", "#e2a05a"));
      path("M-10 -26 H10 V-8 L5 -12 L0 -8 L-5 -12 L-10 -8Z", "#fff1d8");
      path(wide, gradient(0, -42, 0, -14, "#ffdcae", "#f2bd7e"), "#a5662b", 2);
      path("M-12 -42 H12 L10 -14 H-10Z", "#fff1d8");
      path(parcel, null, "#a5662b", 2);
      face(8, 15);
    } else if (kind === "money") {
      dot(0, 0, 43, gradient(-20, -40, 20, 40, "#fffdf0", "#ffe98d", "#f2b52b"), "#c98a17", 2);
      dot(0, 0, 35, null, "#d19a2c", 2.4);
      face(-3, 14);
    } else if (kind === "rating") {
      starShape(46);
      paint(gradient(-16, -40, 16, 40, "#fffad4", "#ffdc48", "#ff9f06"), "#e08d10", 2);
      face(0, 11);
    } else if (kind === "heart") {
      heart(0, 0, 42, gradient(0, -36, 0, 36, "#ffb3ae", "#ff4f6e", "#df1f49"));
      face(-6, 14);
    }
    ctx.restore();
  }

  /** One tile per meaning, drawn large enough to read at phone size. */
  function noticeIcon(kind: NoticeKind, text: string, others: readonly string[]) {
    const tile: Record<NoticeKind, string> = {
      money: primary, parcel: "#d98a3d", rating: "#f5a611", order: accent, person: accent,
      heart: "#f0476b", calendar: mix(blue, "#ba53fb", .66), chat: accent, bell: mix(blue, "#ba53fb", .5),
    };
    const color = tile[kind];
    shadow(14, 6);
    box(-43, -43, 86, 86, 25, gradient(-18, -42, 18, 42, mix(color, white, .5), color, mix(color, ink, .42)), "#ffffff8c", 1.4);
    shadow();
    ctx.save();
    ctx.scale(1.28, 1.28);
    if (kind === "money") {
      dot(3, 4, 21, mix(color, ink, .55));
      token(kind, text, others);
    } else if (kind === "parcel") {
      token(kind);
    } else if (kind === "rating") {
      ctx.translate(0, 2);
      starShape(23);
      ctx.lineWidth = 5;
      ctx.strokeStyle = white;
      ctx.stroke();
      paint(white);
    } else if (kind === "order") {
      path("M-17 -7 H17 L20 20 Q20 23 17 23 H-17 Q-20 23 -20 20Z", white);
      path("M-9 -2 V-9 Q-9 -20 0 -20 Q9 -20 9 -9 V-2", null, white, 4);
      path("M-7 8 L-2 14 L8 3", null, color, 4);
    } else if (kind === "person") {
      dot(-3, -8, 10, white);
      path("M-22 20 Q-22 5 -3 5 Q16 5 16 20Z", white);
      path("M17 -17 V-3 M10 -10 H24", null, white, 4);
    } else if (kind === "heart") {
      heart(0, 1, 23, white);
    } else if (kind === "calendar") {
      box(-20, -17, 40, 37, 7, white);
      box(-20, -17, 40, 12, [7, 7, 0, 0], mix(color, ink, .35));
      path("M-9 -21 V-13 M9 -21 V-13", null, white, 4);
      path("M-9 7 L-2 13 L10 1", null, color, 4);
    } else if (kind === "chat") {
      path("M-21 0 C-22 -25 20 -25 21 -3 Q23 15 3 15 L-17 20 L-15 10 Q-21 6 -21 0", white);
      for (const x of [-9, 0, 9]) dot(x, -2, 2.9, color);
    } else {
      path("M0 -21 C-13 -21 -15 -10 -15 -2 Q-15 8 -21 12 H21 Q15 8 15 -2 C15 -10 13 -21 0 -21", white);
      dot(0, 17, 5, white);
    }
    ctx.restore();
  }

  function givenStars(value: number, elapsed: number, x: number, y: number) {
    for (let i = 0; i < 5; i++) {
      at(x + i * 63, y);
      starShape(27);
      paint("#ffffff1f", "#ffffff4d", 1.6);
      const scale = pop((elapsed - .04 - i * .045) / .18);
      const part = clamp(value - i);
      if (scale > 0 && part > 0) {
        ctx.scale(scale, scale);
        ctx.rotate(-.5 * (1 - scale));
        shadow(14, 2, "#ffb51980");
        ctx.save();
        if (part < 1) { ctx.beginPath(); ctx.rect(-32, -32, 64 * (.08 + .84 * part), 64); ctx.clip(); } starShape(29);
        paint(gradient(-10, -22, 9, 24, "#fffad4", "#ffdc48", "#ff9f06"), "#ffe283", 2);
        ctx.restore();
        shadow();
      }
      ctx.restore();
    }
  }

  /** Largest size for the fewest lines. A slightly smaller whole phrase reads better than a broken one. */
  const fitText = (text: string, width: number, from: number, to: number, limit: number, weight = 600) => {
    let size = from;
    let lines: string[] = [];
    for (let count = 1; count <= limit; count++) {
      const least = count === limit ? to : Math.max(to, Math.ceil(from * .74));
      let best: { size: number; lines: string[]; tear: number } | undefined;
      for (size = from; size >= Math.max(least, best ? best.size * .8 : 0); size--) {
        font(size, weight);
        lines = wrap(ctx, text, width);
        if (lines.length > count || lines.some(line => measure(line) > width)) continue;
        const tear = tornBy(text, lines);
        if (!best || tear < best.tear - .2) best = { size, lines, tear };
        if (tear < .2) break;
      }
      if (best) {
        font(best.size, weight);
        return { size: best.size, lines: best.lines, height: best.lines.length * best.size * 1.34, weight, fits: true };
      }
    }
    return { size: size + 1, lines, height: lines.length * (size + 1) * 1.34, weight, fits: false };
  };

  function scriptCard() {
    const props = config.props ?? config;
    const items = props.items ?? [];
    let heading = props.title?.trim() ?? "";
    let rowsOf = chatRows(items, true);
    if (rowsOf.some(row => compact(row.text) === compact(heading))) heading = "";
    if (!rowsOf.length) {
      rowsOf = [{ text: heading || props.subtitle?.trim() || "", index: 0 }].filter(row => row.text);
      heading = "";
    }
    const lead = props.title?.trim() ? 1 : 0;
    const clock = motionClock(config, Math.max(lead + items.length, 1), durationMs);
    const now = p * clock.total;
    const headAt = heading ? clock.at[0] : 0;
    const sides = notice ? [] : chatSides(rowsOf.map(row => row.text));
    const saidAt = (index: number) => clock.at[Math.min(clock.at.length - 1, items.length ? lead + index : 0)];
    const list = rowsOf.flatMap((row, i) => {
      const at = saidAt(row.index), voice = notice ? undefined : props.rowMarks?.[row.index];
      if (!voice) return [{ text: row.text, at, right: Boolean(sides[i]), note: false }];
      if (voice === "note") return [{ text: row.text, at, right: false, note: true }];
      const who = saidLead(row.text), right = voice === "right";
      if (!who) return [{ text: row.text, at, right, note: false }];
      const wait = Math.max(0, Math.min(1.2, .06 * who.length, (rowsOf[i + 1] ? saidAt(rowsOf[i + 1].index) : clock.total) - at - .5));
      return [{ text: who, at, right: false, note: true }, { text: row.text.slice(who.length).replace(/^[\s:：]+/u, ""), at: at + wait, right, note: false }];
    });
    // Without spoken times the narration may still be captioned below the card.
    const floor = clock.spoken ? 812 : 668;
    const ceiling = suppress ? 250 : 44;
    const area = floor - ceiling;
    const gap = notice ? 20 : 34;
    const head = heading ? fitText(heading, 452, 54, 34, 2, 700) : null;
    const headH = head ? head.height + 26 : 0;

    const mark = suppress ? 0 : notice ? 140 : 164;
    const old = notice ? .9 : 1;
    const layout = (wide: number) => list.map(row => {
      let stars = notice ? chatStars(row.text) : 0;
      let [label, value] = notice && !stars ? noticeValue(row.text) : [row.text, ""];
      const room = (notice ? 322 : 330) * wide;
      let copy = value || stars ? fitText(label, room, value ? 38 : 48, 29, 1) : null;
      if (!copy?.fits) {
        [label, value, stars] = [row.text, "", 0];
        copy = notice ? fitText(label, room, 48, 29, 3) : row.note ? fitText(label, 440 * wide, 36, 27, 3, 600)
          : fitText(label, room, list.length > 3 ? 44 : 54, 31, 3);
      }
      font(copy.size);
      if (row.note) return { ...row, value, stars, copy, width: Math.max(...copy.lines.map(measure)), height: copy.height + 12, kind: "chat" as NoticeKind };
      const width = notice ? 474 * wide : Math.min(room, Math.max(...copy.lines.map(measure))) + 62;
      const height = notice ? (value ? 194 : stars ? 212 : Math.max(136, copy.height + 58)) : Math.max(116, copy.height + 54);
      return { ...row, value, stars, copy, width, height, kind: notice ? chatNoticeKind(row.text) : "chat" as NoticeKind };
    });
    const heightOf = (stack: ReturnType<typeof layout>) => headH
      + stack.reduce((sum, card, i) => sum + card.height * (i < stack.length - 1 ? old : 1) + (i ? gap : 0), 0);
    // Fit the finished card first. A conversation too long for one screen scrolls,
    // the newest message always in view.
    const scaleOf = (height: number) => Math.min(1, Math.max(.76, area / (height + mark)));
    // A tall stack is drawn smaller, so its cards take back the freed width.
    const wide = 1 / scaleOf(heightOf(layout(1)));
    const cards = layout(wide);
    const full = heightOf(cards);
    const k = scaleOf(full);
    const side = 170 / k;
    const seen = (start: number, length = .34) => ease((now - start) / length);
    const z = 1 / k;
    // The last card said is the one the clip ends on: it opens large while the older
    // ones step back and the decoration clears away.
    const final = cards.at(-1);
    const ends = clock.spoken && final && cards.length > 1 && clock.total - final.at > 1.15;
    const closing = ends ? ease((now - final.at + .04) / .56) : 0;
    const markRest = Math.min(mark, Math.max(0, area * z - full));
    const finaleRoom = area * z - full - (suppress ? 0 : 92);
    // Opened with its picture, with its words alone, or not at all: whichever has room.
    const opened = notice && final ? [...(final.stars ? [] : [{ bare: false, more: z * (final.value ? 408 : 218 + final.copy.height * 1.2) - final.height }]),
      ...(final.value || final.stars ? [{ bare: true, more: z * (final.value ? 262 : 306) - final.height }] : [])].find(size => size.more <= finaleRoom) : undefined;
    const finale = !ends ? 0 : notice ? Math.max(0, opened?.more ?? 0)
      : final.height * (Math.max(1, Math.min(1.18, 398 * z / final.width)) - 1);
    const opens = notice && finale > 40 ? closing : 0;
    const markNow = notice ? markRest + (Math.min(markRest, area * z - full - finale) - markRest) * opens : markRest * (1 - closing);
    // The first notice has the screen to itself until the second one: it opens large
    // and takes its place in the stack in the same move that brings the next.
    const opener = cards[0];
    const wait = (cards[1]?.at ?? Infinity) - (opener?.at ?? 0);
    const alone = clock.spoken && wait > .9 ? 1 - ease((now - (opener?.at ?? 0) - wait + .04) / .42) : 0;
    const big = opener && notice ? Math.min(area * z - markRest - headH,
      z * (opener.value ? 408 : opener.stars ? 396 : 218) + (opener.value || opener.stars ? 0 : opener.copy.height * 1.2)) : 0;
    // A message keeps the size it arrived with: a chat only ever moves up.
    const swell = !notice && cards.length === 1 && !opener.note && clock.spoken ? Math.max(1, Math.min(1.16, 404 * z / opener.width)) : 1;
    const extra = !opener ? 0 : notice ? alone * Math.max(0, big - opener.height) : opener.height * (swell - 1);
    const topic = opener && !notice && clock.spoken && wait > .9 && !DOUBTFUL.test(opener.text) ? chatNoticeKind(opener.text) : "bell";
    const hasSticker = topic === "parcel" || topic === "money" || topic === "rating" || topic === "heart";
    // The sticker leaves with the last message, so it needs room beside the others only.
    const spare = area * z - full - extra + (ends ? final.height + gap : 0) - markRest - 24;
    const stickerSize = hasSticker && spare >= 96 ? Math.min(cards.length > 1 ? 190 : 236 * z, spare) : 0;
    const stickerRow = stickerSize ? seen(opener.at + .16, .4) * (stickerSize + 14) * (1 - closing) : 0;
    // One person talking: the wordless sticker is the other one's answer.
    const answers = cards.every(card => !card.right);
    const heights = cards.map((card, i) => {
      const newer = i + 1 < cards.length ? seen(cards[i + 1].at) : 0;
      return { scale: notice ? 1 - (1 - old) * newer : i < cards.length - 1 ? 1 - .14 * closing : 1,
        shown: seen(card.at), height: card.height + (i ? 0 : extra) + (card === final ? (notice ? finale * opens : finale * closing) : 0) };
    });
    const grown = headH + stickerRow + cards.reduce((sum, _, i) =>
      sum + heights[i].shown * (heights[i].height * heights[i].scale + (i ? gap : 0)), 0);
    // The row that replaces the large opening notice is shorter: hold the place it had.
    const held = notice && clock.spoken && wait > .9 && now > opener.at + wait - .1 ? markRest + headH + Math.max(big, opener.height) : 0;
    const stack = Math.max(grown + markNow, held) * k;
    // Resting place: the finished picture is centred; a young stack starts lower and rises.
    let y = ceiling + Math.max(0, area - stack) * (notice ? .5 : .42 + .06 * closing) - Math.max(0, stack - area);
    ctx.save();
    if (stack > area) { ctx.beginPath(); ctx.rect(0, ceiling - 24, 540, 960); ctx.clip(); }
    ctx.translate(270, 0);
    ctx.scale(k, k);
    ctx.translate(-270, 0);
    y /= k;
    if (notice && clock.spoken) drops();
    if (markNow > 60) {
      at(270, y + markNow * (notice ? .47 : .42) + (notice ? 4 : 2) * Math.sin(now * 2.4), markNow / (notice ? 160 : 176));
      if (notice) bell(cards.map(card => now - card.at)); else heroBubble(true);
      ctx.restore();
    }
    y += markNow;
    if (head) {
      ctx.save();
      ctx.globalAlpha *= seen(headAt);
      ctx.textAlign = "center";
      font(head.size, 700);
      ctx.fillStyle = white;
      for (const [i, line] of head.lines.entries()) ctx.fillText(line, 270, y + head.size + i * head.size * 1.34, 456);
      ctx.restore();
      y += headH;
    }
    for (const [i, card] of cards.entries()) {
      const { scale, shown } = heights[i];
      const elapsed = now - card.at;
      const h = heights[i].height * scale;
      if (!notice && !card.note && elapsed < 0) {
        const wait = card.at - (i ? cards[i - 1].at + .3 : 0);
        const typing = Math.min(1.2, wait);
        if (typing > .2 && elapsed > -typing) {
          at(270 + (card.right ? side : -side), y + (i ? gap : 0) + 32, 1.12 * ease((elapsed + typing) / .2));
          box(card.right ? -112 : 0, -30, 112, 60, [30, 30, card.right ? 8 : 30, card.right ? 30 : 8], card.right ? mix(mint, base, .62) : "#33475a", "#ffffff30", 1.2);
          for (let d = 0; d < 3; d++) dot((card.right ? -112 : 0) + 30 + d * 26, -6 * Math.max(0, Math.sin(now * 9 - d * .9)), 6.5, d === 1 ? mint : white);
          ctx.restore();
        }
      }
      if (elapsed <= 0) continue;
      y += i ? gap * shown : 0;
      const enter = pop(elapsed / .42);
      ctx.save();
      ctx.globalAlpha *= ease(elapsed / .2);
      if (notice) noticeCard(card, y + h / 2, scale, enter, elapsed, i === cards.length - 1 || now < cards[i + 1].at);
      else message(card, y + h / 2, enter, elapsed, i === cards.length - 1, i === cards.length - 1 && i ? 1 + finale / card.height * closing : scale * (i ? 1 : swell),
        i < cards.length - 1 ? closing : 0);
      ctx.restore();
      y += h * shown;
      if (!i && stickerRow) {
        const land = pop((elapsed - .24) / .36) * (1 - closing);
        const turn = answers ? -1 : 1;
        if (answers) {
          at(270 + side, y + 14, 1);
          ctx.globalAlpha *= 1 - closing;
          avatar(true, stickerSize - 36, Math.max(0, land));
          ctx.restore();
        }
        at(270 - turn * (side - stickerSize * .56), y + 14 + stickerSize * .5, Math.max(0, land), turn * (-.05 + .035 * Math.sin(now * 2.1) - .3 * (1 - land)));
        ctx.globalAlpha *= 1 - closing;
        sticker(topic, stickerSize * .94);
        ctx.restore();
        y += stickerRow;
      }
    }
    // A kind last message ends the chat warmly: a short trail of hearts rises from it
    // through the space beside the older messages of the same person.
    if (!notice && final && ends && warmMessage(final.text) && cards.every(card => card.right === final.right)) {
      const top = y - final.height - finale * closing;
      for (let i = 0; i < 4; i++) {
        const t = clamp((now - final.at - .42 - i * .13) / .6);
        if (t <= 0) continue;
        at(270 + (final.right ? -1 : 1) * ([224, 190, 219, 196][i] + 5 * Math.sin(now * 1.8 + i * 2)), top - 24 - i * 56 + 70 * (1 - ease(t)), pop(t), .16 * Math.sin(now * 1.5 + i * 2));
        ctx.globalAlpha *= 1 - i * .16;
        heart(0, 0, [21, 16, 13, 9][i], i === 1 ? gradient(0, -20, 0, 20, white, mint) : gradient(0, -22, 0, 20, "#ffb3ae", "#ff4f6e", "#df1f49"));
        ctx.restore();
      }
    }
    ctx.restore();

    type Card = (typeof cards)[number];
    /**
     * What the first notice is about falls in behind its card, and leaves when the next one comes.
     * Coins fall for the notice that money has come in, wherever it stands.
     */
    function drops() {
      const firstLook = isFirstLookText();
      const source = firstLook || TOKENS.has(opener.kind) && opener.kind !== "money" ? opener : cards.find(card => card.kind === "money" && chatPaidIn(card.text));
      if (!source || !TOKENS.has(source.kind)) return;
      const next = cards[cards.indexOf(source) + 1]?.at, stays = (next ?? (firstLook ? Infinity : clock.total + 1)) - source.at;
      if (!(stays > .9)) return;
      const away = clamp((now - source.at - stays + .1) / .42);
      if (away >= 1) return;
      for (let j = 0; j < 7; j++) {
        const t = now - source.at - .1 - j * .07;
        if (t <= 0) continue;
        const slot = [0, 3, 6, 2, 5, 1, 4][j];
        const fall = clamp(t / .52), after = Math.max(0, t - .52);
        const hop = Math.abs(Math.sin(after * 11)) * 26 * Math.exp(-6 * after);
        at(270 + (slot - 3) * 78 / k, (-70 + (996 + (j * 5 % 4) * 3) * fall * fall - hop + (150 + j * 12) * away * away) / k,
          1.42 / k, (j * 5 % 7 - 3) * .05 + 3 * (1 - fall) * (j % 2 ? 1 : -1));
        shadow(9, 5);
        token(source.kind, source.text, cards.map(card => card.text));
        shadow();
        ctx.restore();
      }
    }
    function noticeCard(card: Card, cy: number, scale: number, enter: number, elapsed: number, newest: boolean) {
      at(270, cy + 74 * (1 - enter), scale * (.88 + .12 * enter), .03 * (1 - enter));
      const { width: w, copy } = card;
      const open = card === opener ? alone : card === final ? opens : 0;
      const h = card.height + (card === opener ? extra : card === final ? finale * opens : 0);
      const to = (row: number, large: number) => row + (large - row) * open;
      const tint = card.kind === "money" ? mint : card.kind === "rating" ? "#ffd45c" : card.kind === "parcel" ? "#f4bd7d" : mix(accent, white, .35);
      const lit = newest ? 1 : 1 - ease((now - cards[cards.indexOf(card) + 1].at) / .4);
      if (lit > 0) { ctx.save(); ctx.globalAlpha *= .55 * lit; glow(to(-150, 0), to(0, -h * .2), to(215, 300), tint + "70"); ctx.restore(); }
      shadow(22, 13);
      box(-w / 2, -h / 2, w, h, 38, gradient(-215, -h / 2, 204, h / 2, mix(blue, "#7687ad", .74), mix(base, "#4a5f8c", .7),
        mix(base, "#41567e", .62), mix(blue, "#42558c", .76)), gradient(0, -h / 2, 0, h / 2, "#f0f8ffcc", "#a3d5ff5c", "#859aff50"), 1.5);
      shadow();
      if (lit > 0) {
        ctx.save();
        ctx.globalAlpha *= lit;
        ctx.strokeStyle = tint;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }
      const ix = -w / 2 + 70;
      at(ix * (1 - open * open), to(0, -h / 2 + 104 * z), .7 + .3 * pop((elapsed - .06) / .34), .05 * Math.sin(elapsed * 16) * Math.exp(-3.4 * elapsed));
      const tile = 1.08 + ((1.68 + .03 * Math.sin(now * 3)) * z - 1.08) * open * open;
      const bare = card === final && card !== opener && Boolean(opened?.bare);
      const shown = bare ? tile * (1 - open) : tile;
      ctx.scale(shown, shown);
      if (shown > .02) noticeIcon(card.kind, card.text, cards.map(other => other.text));
      ctx.restore();
      const x = -w / 2 + 138;
      ctx.textAlign = "left";
      font(copy.size, copy.weight);
      ctx.fillStyle = card.value ? "#dbeaff" : white;
      const first = card.value ? -h / 2 + 68 : card.stars ? -h / 2 + 78 : -copy.height / 2 + copy.size * 1.02;
      // Alone, the words stand centred under the picture. On the way to the row they slide and shrink.
      const grow = to(1, Math.min((bare && card.stars ? 1.6 : 1.24) * z, (w - 56) / Math.max(...copy.lines.map(measure))));
      for (const [j, line] of copy.lines.entries()) {
        at(to(x, -measure(line) * grow / 2), to(first + j * copy.size * 1.34, -h / 2 + (bare ? 34 : 196) * z + (j + .82) * copy.size * grow * 1.3), grow);
        ctx.fillText(line, 0, 0);
        ctx.restore();
      }
      if (card.value) {
        let size = 84;
        font(size, 700);
        while (size > 44 && measure(card.value) > 308) font(--size, 700);
        size = to(size, Math.min(132 * z, size * (w - 44) / measure(card.value)));
        font(size, 700);
        const foot = h / 2 - to(40, 44 * z);
        shadow(22, 0, tint + "66");
        ctx.fillStyle = gradient(0, foot - size * .8, 0, foot + size * .24, white, mix(tint, white, .36), tint);
        ctx.fillText(card.value, to(x - 2, -measure(card.value) / 2), foot);
        shadow();
      }
      if (card.stars) {
        at(to(x + 153, 0), h / 2 - to(62, bare ? 92 * z : 74), to(1, 1.34));
        givenStars(card.stars, elapsed - .12 * open, -126, 0);
        ctx.restore();
      }
      ctx.restore();
    }

    function message(card: Card, cy: number, enter: number, elapsed: number, last: boolean, grow: number, back: number) {
      const { width: w, height: h, right, copy } = card;
      if (card.note) {
        at(270, cy + 18 * (1 - enter), grow);
        ctx.textAlign = "center";
        font(copy.size, copy.weight);
        ctx.fillStyle = "#e3f4f1";
        for (const [j, line] of copy.lines.entries()) ctx.fillText(line, 0, (j - (copy.lines.length - 1) / 2) * copy.size * 1.34 + copy.size * .35);
        ctx.restore();
        return;
      }
      at(270 + (right ? side : -side), cy + 30 * (1 - enter), (.82 + .18 * enter) * grow, (right ? -.04 : .04) * (1 - enter));
      const left = right ? -w : 0;
      // Messages already read turn to dark glass, so the last one is the bright one.
      const read = [mix(base, right ? mint : "#b9d6e6", .34), mix(base, right ? mint : "#b9d6e6", .26), mix(base, right ? mint : "#b9d6e6", .2)];
      avatar(right, h / 2 - 34, enter);
      shadow(17, 10);
      box(left, -h / 2, w, h, right ? [34, 34, 8, 34] : [34, 34, 34, 8],
        gradient(0, -58, 44, 60, ...(right ? [mix(mint, white, .44), mint, mix(mint, ink, .11)] : ["#ffffff", "#f3f8f9", "#e6f0f3"]).map((tone, i) => mix(tone, read[i], back))),
        back > .5 ? mint + "66" : "#ffffff99", 1.2);
      shadow();
      ctx.textAlign = "center";
      font(copy.size, copy.weight);
      ctx.fillStyle = back > .5 ? "#eefcf8" : ink;
      for (const [j, line] of copy.lines.entries()) {
        ctx.fillText(line, left + w / 2, (j - (copy.lines.length - 1) / 2) * copy.size * 1.34 + copy.size * .35);
      }
      const reaction = pop((elapsed - .3) / .3) * (1 - back);
      if (reaction > .02) {
        at(right ? left + 14 : w - 12, h / 2 - 2, reaction * (last ? 1 + .2 * closing : 1), right ? -.12 : .1);
        shadow(5, 3);
        dot(0, 0, 24, "#203044", "#ffffff66", 1.4);
        shadow();
        if (right) sparkle(0, 0, 17, "#ffda65");
        else heart(0, 1, 15 + (last ? 1.6 * Math.sin(elapsed * 6) : 0), gradient(0, -13, 0, 12, "#ffaba7", "#ff4160", "#ef224c"));
        ctx.restore();
      }
      ctx.restore();
    }
  }

  if (script) {
    scriptCard();
    ctx.restore();
    return;
  }

  // Leave the caption band free on scripted inserts. The poster recipes have
  // no caption overlay and can use the taller stack shown in the studies.
  const bottom = script ? 653 : 828;
  const ceiling = suppress ? 246 : 35;
  const gap = script && !shortChat ? 19 : 30;
  const maxWidth = notice ? 324 : 312;
  const leading = motionQuantities(title).find(q => q.index === 0)?.[0]
    ?? title.match(/^[+−-]?[฿$]?[0-9๐-๙]+(?:[.,][0-9๐-๙]+)*%?(?=\s|$)/u)?.[0];
  const metric = notice && leading && leading.length <= 14 && title.length <= 30 ? leading : "";
  const headline = title.slice(metric.length).trim();
  let titleSize = amount ? 42 : metric ? 38 : 54;
  font(titleSize, 700);
  if (measure(headline) > 446 && measure(headline) <= 446 * titleSize / 41) {
    titleSize = Math.floor(446 * titleSize / measure(headline));
    font(titleSize, 700);
  }
  let titleLines = wrap(ctx, headline, 446);
  while (titleSize > 25 && titleLines.length > 2) {
    font(--titleSize, 700);
    titleLines = wrap(ctx, headline, 446);
  }
  font(25, 500);
  const subLines = wrap(ctx, subtitle, 442);
  const titlePitch = titleSize * 1.32;
  const headHeight = (amount ? 126 : metric ? 102 : 0) + titleLines.length * titlePitch + subLines.length * 35;
  const rowBudget = bottom - ceiling - headHeight - (headHeight ? 26 : 0);
  const layoutRows = (size: number) => {
    font(size);
    return rows.map((text, index) => {
      const lines = wrap(ctx, text, maxWidth);
      const width = Math.max(shortChat ? 250 : 156, Math.min(maxWidth, Math.max(...lines.map(measure))) + 48);
      const minHeight = fiveStars ? 166 : shortChat ? 110 : notice ? 99 : 76;
      const height = Math.max(minHeight, Math.ceil(lines.length * size * 1.38 + (notice ? 40 : 33)));
      return { lines, width, height, index };
    });
  };
  const stackHeight = (list: {height: number}[]) => list.reduce((h, row) => h + row.height + (h ? gap : 0), 0);
  let size = shortChat ? 42 : fiveStars ? 38 : notice ? 29 : 30;
  let all = layoutRows(size);
  while (size > 24 && stackHeight(all) > rowBudget - (suppress ? 0 : 138)) all = layoutRows(--size);
  const pages: (typeof all)[] = [[]];
  for (const row of all) {
    const last = pages[pages.length - 1];
    if (last.length && stackHeight(last) + gap + row.height > rowBudget) pages.push([]);
    pages[pages.length - 1].push(row);
  }
  const page = Math.min(Math.floor(p * pages.length), pages.length - 1);
  const local = p * pages.length - page;
  const visible = pages[page];
  const starts = visible.map((_, i) => i === 0 ? (amount ? .21 : -.035) : i * .46 / (visible.length - 1));
  const room = rowBudget - Math.max(...pages.map(stackHeight));
  const heroScale = suppress ? 0 : Math.min(script ? 1.32 : 1.06, Math.max(0, room / 161));
  const extra = Math.max(0, room - heroScale * 161);
  const top = ceiling + extra * (script ? .43 : .13);
  const headY = top + heroScale * 161;
  if (heroScale > .35) {
    at(270, top + heroScale * 74 + 4 * Math.sin(time * 2.4), heroScale);
    if (notice) bell(starts.map(start => (local - start) * 5)); else heroBubble();
    ctx.restore();
  }

  let y = headY;
  ctx.textAlign = "center";
  if (metric) {
    font(94, 700);
    shadow(24, 0, mint + "4d");
    ctx.fillStyle = gradient(0, y + 11, 0, y + 92, white, mix(mint, white, .38), mint);
    ctx.fillText(metric, 270, y + 84, 458);
    shadow();
    y += 102;
  }
  font(titleSize, 700);
  for (const line of titleLines) {
    const w = measure(line);
    const cuts = cardCutBoundaries(line, TURNED_WIDTH_OF_LINE);
    const split = cuts.sort((a, b) => Math.abs(a - line.length * .54) - Math.abs(b - line.length * .54))[0];
    ctx.fillStyle = metric || amount ? white : mint;
    if (!metric && !amount && split && w > 195) {
      const g = ctx.createLinearGradient(270 - w / 2, 0, 270 + w / 2, 0);
      const stop = clamp(measure(line.slice(0, split)) / w);
      g.addColorStop(stop, white);
      g.addColorStop(stop, mint);
      ctx.fillStyle = g;
    }
    ctx.fillText(line, 270, y + titleSize, 446);
    y += titlePitch;
  }
  if (amount) {
    // Pulse the supplied figure on arrival. Intermediate monetary values
    // would imply transactions the script never mentions.
    const beat = Math.sin(Math.PI * clamp((local - .21) / .12));
    at(270, y + 61, .89 + .11 * pop(local / .17) + .035 * beat);
    font(102, 700);
    shadow(26, 0, mint + "66");
    ctx.fillStyle = gradient(0, -48, 0, 38, white, mix(mint, white, .38), mint);
    ctx.fillText(amount, 0, 33, 452);
    ctx.restore();
    y += 126;
  }
  font(25, 500);
  ctx.fillStyle = "#daecf5";
  for (const line of subLines) {
    ctx.fillText(line, 270, y + 26, 442);
    y += 35;
  }
  if (headHeight) y += 26;

  const lift = suppress ? 0 : Math.min(55, (visible.length - 1) * 23);
  y += lift * (1 - ease(local / .54));
  for (const [i, row] of visible.entries()) {
    const { height, width, lines, index } = row;
    const right = !notice && index % 2 === 1;
    const x = notice ? 270 : right ? 434 : 106;
    const cy = y + height / 2;
    y += height + gap;
    const elapsed = local - starts[i];
    if (!notice && elapsed < 0 && elapsed > -.13) {
      at(x, cy, ease((elapsed + .13) / .05));
      box(right ? -102 : 0, -27, 102, 54, 26, "#314253");
      for (let d = 0; d < 3; d++) dot((right ? -1 : 1) * (29 + d * 22), -5 * Math.sin(11 * time + d), 5.5, d === 1 ? mint : white);
      ctx.restore();
    }
    if (elapsed <= 0) continue;
    const enter = pop(elapsed / .11);
    const color = [primary, accent, mix(blue, "#ba53fb", .66)][fiveStars ? 2 : index % 3];
    at(x, cy + (notice ? 56 : 28) * (1 - enter), 1 - (notice ? .1 : .2) * (1 - enter), (right ? -.04 : .04) * (1 - enter));
    ctx.globalAlpha *= ease(elapsed / .065);
    const left = right ? -width : 0;
    if (notice) {
      shadow(18, 11);
      const glass = gradient(-215, -58, 204, 73, mix(blue, "#687590", .79), mix(base, "#405378", .65),
        mix(base, "#41567e", .58), mix(blue, "#394878", .77));
      const edge = gradient(0, -height / 2, 0, height / 2, "#ebf6ffbb", "#a3d5ff52", "#859aff49");
      box(-232, -height / 2, 464, height, 30, glass, edge, 1.4);
      shadow();
      if (elapsed < .24) {
        ctx.save();
        ctx.globalAlpha *= .65 * (1 - ease(elapsed / .24));
        ctx.strokeStyle = mix(color, white, .48);
        ctx.lineWidth = 2.6;
        ctx.stroke();
        ctx.restore();
      }
      icon(index, color);
      if (fiveStars) rating(elapsed);
    } else {
      avatar(right, height / 2 - 34, enter);
      shadow(15, 9);
      const fill = right ? gradient(0, -58, 44, 60, mix(mint, white, .44), mint, mix(mint, ink, .11))
        : gradient(0, -60, 50, 60, "#ffffff", "#e6f0f3");
      box(left, -height / 2, width, height, right ? [30, 30, 6, 30] : [30, 30, 30, 6], fill, "#ffffff88", 1.2);
      shadow();
      const reaction = pop((elapsed - .08) / .08);
      if (reaction > 0) {
        at(right ? left + 12 : width - 10, height / 2 - 4, reaction, right ? -.12 : .1);
        shadow(5, 3);
        dot(0, 0, 21, "#203044", "#ffffff55");
        shadow();
        if (right) sparkle(0, 0, 15, "#ffda65");
        else heart(0, 1, 13, gradient(0, -13, 0, 12, "#ffaba7", "#ff4160", "#ef224c"));
        ctx.restore();
      }
    }
    ctx.textAlign = shortChat ? "center" : "left";
    font(size);
    for (const [j, line] of lines.entries()) {
      ctx.fillStyle = notice ? white : ink;
      if (notice && !fiveStars && /\p{N}/u.test(line)) ctx.fillStyle = mix(color, white, .63);
      const baseline = (j - (lines.length - 1) / 2) * size * 1.38 + size * .35;
      ctx.fillText(line, notice ? -121 : left + (shortChat ? width / 2 : 24), baseline - (fiveStars ? 33 : 0), maxWidth);
    }
    ctx.restore();
  }
  ctx.restore();
}
