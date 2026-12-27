import type { MotionTemplateConfig } from "../lib/motion-broll-catalog";
import { motionQuantities, motionTextBoundaries } from "../lib/motion-text";
import { cardCutBoundaries } from "../lib/tts-timing";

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

// A script subtitle is often the entire transcript repeated under its constituent
// messages. Keep the reported-speech context even when the clip owns the header.
function chatCopy(config: MotionTemplateConfig) {
  const props = config.props ?? config;
  const script = props.copySource === "script";
  const rows: string[] = [];
  for (const raw of props.items ?? []) {
    const text = raw.trim();
    if (!text || rows.some(row => compact(row) === compact(text))) continue;
    const last = rows.at(-1);
    if (last && (/[0-9๐-๙]$/u.test(last) && /^(?:ชุด|รายการ|บาท|คน|ชิ้น|วัน|ครั้ง|กล่อง|เล่ม|ห้อง|%)/u.test(text)
      || /^(?:และ|แล้ว|หรือ|จากนั้น|ถ้า|แต่|ไม่เกิน|อย่างน้อย|ปี)$/u.test(last)
      || (script && /(?:พิมพ์คำว่า|คำว่า|อีก|เพิ่ม|จำนวน)$/u.test(last))
      || (script && /^ใต้คลิป/u.test(text)))) {
      rows[rows.length - 1] += " " + text;
    } else rows.push(text);
  }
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
  const quantities = [...motionQuantities(text),
    ...text.matchAll(/[+−-]?[฿$]?[0-9๐-๙]+(?:[.,][0-9๐-๙]+)*(?:\s*(?:ชุด|รายการ|กล่อง|ครั้ง|บาท|ชิ้น|%))?/gu)];
  const safe = (cut: number) => !quantities.some(q => cut > q.index! && cut < q.index! + q[0].length)
    && !(text.slice(0, cut).endsWith("ราย") && text.slice(cut).startsWith("ละเอียด"));
  const preferred = new Set(motionTextBoundaries(text));
  const cuts = [0, ...cardCutBoundaries(text).filter(safe), text.length];
  const cost = cuts.map(() => Infinity);
  const next = cuts.map(() => cuts.length - 1);
  cost[cost.length - 1] = 0;
  for (let i = cuts.length - 2; i >= 0; i--) {
    for (let j = i + 1; j < cuts.length; j++) {
      const line = text.slice(cuts[i], cuts[j]).trim();
      if (!line) continue;
      const ratio = width(line) / maxWidth;
      if (ratio > 1 && j > i + 1) break;
      const penalty = j === cuts.length - 1 ? 0 : /\s/u.test(text.slice(cuts[j] - 1, cuts[j] + 1))
        ? 0 : preferred.has(cuts[j]) ? .08 : .23;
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

export function paintStudyChat(ctx: Context, config: MotionTemplateConfig, p: number, suppress: boolean): void {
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

  function bell() {
    let angle = .13 + .045 * Math.sin(time * 3);
    for (const start of starts) {
      const t = (local - start) * 5;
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

  function heroBubble() {
    at(-3, 0, 1.04, -.115 + .038 * Math.sin(2.6 * time) - .38 * (1 - ease(p / .13)));
    glow(0, 0, 147, mint + "78");
    const body = "M-70 -15 Q-70 -53 -31 -54 H33 Q70 -54 70 -15 V5 Q70 43 33 43 L-10 43 Q-19 59 -42 65 Q-48 66 -46 59 L-43 42 Q-70 36 -70 7Z";
    at(1, 7);
    shadow(24, 9);
    path(body, mix(primary, ink, .46));
    ctx.restore();
    path(body, gradient(-35, -55, 20, 58, "#cafff9", mint, primary, mix(primary, ink, .45)), "#afffeab5", 1.4);
    path("M-60 -19 Q-58 -46 -29 -46 L11 -46 M60 -4 Q60 31 35 34", null, "#ecfffcc0", 4);
    shadow(4, 4);
    heart(0, -4, 30 + 3 * Math.cos(4 * time), gradient(0, -29, 0, 29, "#ffffff", white, "#bcf4ed"));
    ctx.restore();
    at(61, 18 + 7 * Math.sin(time * 2 + .7), .82 + .21 * pop((p - .04) / .1), .2);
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
    if (notice) bell(); else heroBubble();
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
    const cuts = cardCutBoundaries(line);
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
