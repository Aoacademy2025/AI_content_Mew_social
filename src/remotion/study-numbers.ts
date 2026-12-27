import type { MotionTemplateConfig } from "../lib/motion-broll-catalog";
import { mixFrameColor as mix } from "../lib/motion-frames";
import { countDigits, readNumberScene, type NumberScene, type PriceScene, type SavingScene, type ValueScene, type VersusScene } from "../lib/motion-number-scene";
import { motionTextBoundaries } from "../lib/motion-text";
import { inkFor } from "./ClipMotionArt";
import { motionSubject, paintAction } from "./MotionAction";

type Ctx = CanvasRenderingContext2D;
type Ink = string | CanvasGradient;
const TAU = Math.PI * 2;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const out = (n: number) => 1 - (1 - clamp(n)) ** 3;
const smooth = (n: number) => { const t = clamp(n); return t * t * (3 - 2 * t); };
const pop = (n: number) => { const t = clamp(n) - 1; return 1 + 2.4 * t ** 3 + 1.4 * t ** 2; };

/** Everything is drawn in 540 × 960 design units and is a pure function of the time. */
type Stage = {
  c: Ctx;
  /** Seconds since the card started; stops before the end so the finished picture is still. */
  t: number;
  /** When text number `i` of `count` is spoken. */
  at: (i: number, count: number) => number;
  /** Latest moment something may still arrive. */
  last: number;
  top: number;
  low: boolean;
  font: string;
  bg: string;
  primary: string;
  accent: string;
  ink: string;
  dark: boolean;
  glass: boolean;
};

/** Yellow dimmed over a dark page turns olive; its shadows and glows lean orange instead. */
function ember(color: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  return r > 190 && g > 150 && b < 150 && g > b + 60 ? mix(color, "#F97316", 0.55) : color;
}
const chroma = (color: string) => {
  const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  return Math.max(...rgb) - Math.min(...rgb);
};

const HOLD = 0.9;
const BOTTOM = 738;

function box(c: Ctx, x: number, y: number, w: number, h: number, r: number, fill?: Ink, stroke?: Ink, line = 2) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = line; c.stroke(); }
}
function oval(c: Ctx, x: number, y: number, rx: number, ry: number, fill: Ink) {
  c.beginPath();
  c.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), 0, 0, TAU);
  c.fillStyle = fill;
  c.fill();
}
function trace(c: Ctx, ink: Ink, width: number, ...xy: number[]) {
  c.beginPath();
  c.moveTo(xy[0], xy[1]);
  for (let i = 2; i < xy.length; i += 2) c.lineTo(xy[i], xy[i + 1]);
  c.strokeStyle = ink;
  c.lineWidth = width;
  c.stroke();
}
function shape(c: Ctx, fill: Ink, ...xy: number[]) {
  c.beginPath();
  c.moveTo(xy[0], xy[1]);
  for (let i = 2; i < xy.length; i += 2) c.lineTo(xy[i], xy[i + 1]);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
}
function glow(c: Ctx, x: number, y: number, rx: number, ry: number, color: string, alpha: number) {
  c.save();
  c.globalAlpha *= alpha;
  c.translate(x, y);
  c.scale(rx, ry);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, color);
  g.addColorStop(0.5, `${color}66`);
  g.addColorStop(1, `${color}00`);
  c.fillStyle = g;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
}
function fade(c: Ctx, x: number, y: number, x2: number, y2: number, ...colors: string[]) {
  const g = c.createLinearGradient(x, y, x2, y2);
  colors.forEach((color, i) => g.addColorStop(i / Math.max(1, colors.length - 1), color));
  return g;
}
/** A line of a tick, drawn from its start. */
function tick(c: Ctx, x: number, y: number, s: number, ink: Ink, width: number, done: number) {
  if (done <= 0) return;
  const a = clamp(done / 0.4), b = clamp((done - 0.4) / 0.6);
  c.save();
  c.lineCap = "round";
  c.lineJoin = "round";
  const xy = [x - s * 0.5, y + s * 0.02, x - s * 0.5 + s * 0.36 * a, y + s * 0.02 + s * 0.36 * a];
  if (b) xy.push(x - s * 0.14 + s * 0.66 * b, y + s * 0.38 - s * 0.78 * b);
  trace(c, ink, width, ...xy);
  c.restore();
}

const weightFor = (text: string, weight: number) => /[\u0E00-\u0E7F]/u.test(text) ? Math.min(weight, 700) : weight;

/** One line when a little smaller is enough, else balanced lines cut at phrase or word edges. */
function layout(c: Ctx, font: string, text: string, width: number, size: number, min: number, weight: number, max: number) {
  const copy = text.replace(/\s+/gu, " ").trim();
  const heavy = weightFor(copy, weight);
  const measure = (line: string) => c.measureText(line).width;
  c.font = `${heavy} ${size}px ${font}`;
  const single = Math.min(size, Math.floor(size * width / Math.max(1, measure(copy))));
  if (single >= Math.max(min, size * 0.8) || max < 2) return { rows: [copy], size: Math.max(12, single), weight: heavy };
  const known = motionTextBoundaries(copy);
  // Thai without a known phrase edge still wraps between words rather than turning tiny.
  const words = [...new Intl.Segmenter("th", { granularity: "word" }).segment(copy)].map(word => word.index).slice(1);
  for (const cuts of single >= min ? [known] : [known, words]) for (let s = size; s >= min; s -= 1) {
    c.font = `${heavy} ${s}px ${font}`;
    const phrase = cuts.filter(cut => /\s/u.test(copy[cut - 1] ?? "") || /\s/u.test(copy[cut] ?? ""));
    const joint = cuts.filter(cut => /^(?:กับ|สำหรับ|ของ|ที่|เพื่อ|และ|แต่|โดย|เพราะ|เมื่อ)/u.test(copy.slice(cut))
      && Math.min(measure(copy.slice(0, cut)), measure(copy.slice(cut))) > measure(copy) * 0.24);
    for (const edges of [phrase, joint, cuts]) {
      let best: string[] | undefined, spread = Infinity;
      for (const cut of edges) {
        const rows = [copy.slice(0, cut).trim(), copy.slice(cut).trim()];
        const w = rows.map(measure);
        if (rows.every(Boolean) && Math.max(...w) <= width && Math.abs(w[0] - w[1]) < spread) { best = rows; spread = Math.abs(w[0] - w[1]); }
      }
      if (best) return { rows: best, size: s, weight: heavy };
      if (max > 2) for (const a of edges) for (const b of edges) if (b > a) {
        const rows = [copy.slice(0, a).trim(), copy.slice(a, b).trim(), copy.slice(b).trim()];
        const w = rows.map(measure);
        if (rows.every(Boolean) && Math.max(...w) <= width && Math.max(...w) - Math.min(...w) < spread) { best = rows; spread = Math.max(...w) - Math.min(...w); }
      }
      if (best) return { rows: best, size: s, weight: heavy };
    }
  }
  return { rows: [copy], size: Math.max(12, single), weight: heavy };
}
/** Draws centred on `y` and returns the height used. */
function write(
  s: Stage, text: string, x: number, y: number, width: number, size: number,
  { min = 24, weight = 700, max = 2, ink = s.ink as Ink, align = "center" as CanvasTextAlign, lead = 1.32 } = {},
) {
  if (!text) return 0;
  const { c } = s;
  const l = layout(c, s.font, text, width, size, min, weight, max);
  c.font = `${l.weight} ${l.size}px ${s.font}`;
  c.textAlign = align;
  c.textBaseline = "middle";
  c.fillStyle = ink;
  const step = l.size * lead;
  l.rows.forEach((row, i) => c.fillText(row, x, y + (i - (l.rows.length - 1) / 2) * step));
  return l.rows.length * step;
}
/** Runs `draw` with the entrance of something that starts at `start`. */
function enter(s: Stage, start: number, draw: (shown: number) => void, rise = 18, span = 0.4) {
  const shown = out((s.t - start) / span);
  if (shown <= 0) return;
  s.c.save();
  s.c.globalAlpha *= shown;
  s.c.translate(0, rise * (1 - shown));
  draw(shown);
  s.c.restore();
}

function backdrop(s: Stage, cy: number) {
  const { c, bg, primary, accent, ink, dark } = s, warm = ember(primary) !== primary;
  c.fillStyle = dark
    ? fade(c, 0, 0, 0, 960, mix(bg, "#000000", 0.3), mix(bg, primary, warm ? 0 : 0.06), mix(mix(bg, "#000000", 0.2), primary, warm ? 0 : 0.08))
    : fade(c, 0, 0, 0, 960, mix(bg, "#FFFFFF", 0.35), bg, mix(bg, primary, 0.12));
  c.fillRect(0, 0, 540, 960);
  const breath = 1 + 0.04 * Math.sin(s.t * 1.5);
  glow(c, 270, cy, 400 * breath, 440 * breath, ember(primary), dark ? (warm ? 0.24 : 0.34) : 0.16);
  if (chroma(accent) > 40) glow(c, 520, 900, 380, 300, ember(accent), dark ? 0.13 : 0.12);
  c.fillStyle = ink;
  c.save();
  c.globalAlpha *= dark ? 0.09 : 0.12;
  for (let y = 26; y < 960; y += 34) for (let x = 31; x < 540; x += 34) { c.beginPath(); c.arc(x, y, 1.3, 0, TAU); c.fill(); }
  c.restore();
  if (s.glass) return;
  // A floor that carries the light into the lower third, where captions may sit.
  c.save();
  c.beginPath();
  c.rect(0, 742, 540, 218);
  c.clip();
  for (let i = -9; i <= 9; i++) trace(c, fade(c, 0, 742, 0, 960, `${primary}00`, `${primary}3A`), 1.2, 270 + i * 30, 742, 270 + i * 118, 960);
  for (let i = 0; i < 7; i++) {
    const y = 742 + 218 * ((i + (s.t * 0.12) % 1) / 7) ** 1.8;
    trace(c, fade(c, 0, 0, 540, 0, `${primary}00`, `${primary}33`, `${primary}00`), 1.2, 0, y, 540, y);
  }
  c.restore();
}

function panel(s: Stage, x: number, y: number, w: number, h: number, r = 34) {
  const { c, ink, primary, accent, dark } = s;
  c.save();
  c.shadowColor = dark ? "#00000066" : "#0000001F";
  c.shadowBlur = 40;
  c.shadowOffsetY = 18;
  box(c, x, y, w, h, r, dark ? mix(s.bg, primary, 0.13) : "#FFFFFF");
  c.restore();
  box(c, x, y, w, h, r, fade(c, x, y, x + w, y + h, `${ink}1C`, `${ink}06`, `${primary}1F`), fade(c, x, y, x + w, y + h, `${accent}AA`, `${ink}22`, `${primary}99`), 1.8);
  trace(c, fade(c, x + r, 0, x + w - r, 0, `${ink}00`, `${ink}77`, `${ink}00`), 1.6, x + r, y + 1, x + w - r, y + 1);
}

function closedBook(s: Stage, x: number, y: number, w: number, h: number, cover: string, i: number) {
  const { c } = s;
  box(c, x, y, w, h, 5, fade(c, 0, y, 0, y + h, mix(cover, "#FFFFFF", 0.22), cover, mix(cover, "#000000", 0.28)));
  const paper = inkFor(cover) === "#000000" ? mix(cover, "#17324A", 0.55) : "#FFFFFF";
  box(c, x + w - 15, y + h * 0.17, 12, h * 0.66, 2, "#F2F6EE");
  for (let k = 1; k < 3; k++) trace(c, "#8FA3AE", 0.8, x + w - 15, y + h * (0.17 + k * 0.22), x + w - 3, y + h * (0.17 + k * 0.22));
  c.save();
  c.globalAlpha *= 0.82;
  box(c, x + 16, y + h * 0.2, 7, h * 0.6, 2, paper);
  box(c, x + 40 + (i * 23) % 40, y + h * 0.36, w * 0.34, h * 0.28, h * 0.14, paper);
  c.restore();
}

/** The open book lies with its spine foot on (x, y); `flip` 0..1 turns one page. */
function openBook(s: Stage, x: number, y: number, k: number, flip: number) {
  const { c, primary } = s;
  c.save();
  c.translate(x, y);
  c.scale(k, k);
  c.lineJoin = "round";
  c.lineCap = "round";
  const leaf = (side: number, spread: number, lift: number, fill: Ink) => {
    c.beginPath();
    c.moveTo(0, -6);
    c.quadraticCurveTo(side * spread * 0.42, -26 - lift * 0.8, side * spread, -10 - lift);
    c.lineTo(side * spread, -102 - lift);
    c.quadraticCurveTo(side * spread * 0.42, -122 - lift * 0.8, 0, -98);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  };
  // Cover, then the block of pages, then the two open pages.
  shape(c, mix(primary, "#04121C", 0.72), -128, -88, 0, -84, 128, -88, 128, 2, 4, 8, -4, 8, -128, 2);
  trace(c, primary, 3.4, -128, -88, -128, 2, -4, 8, 4, 8, 128, 2, 128, -88);
  for (const side of [-1, 1]) for (let i = 2; i >= 0; i--) leaf(side, 116 - i * 0, -i * 3, i ? "#9FC6D8" : side < 0 ? fade(c, -116, 0, 0, 0, "#D8F3FF", "#A9DDF3") : fade(c, 0, 0, 116, 0, "#C9E6F1", "#F7FBF0"));
  const text = (side: number, spread: number, lift: number, alpha: number) => {
    c.save();
    c.globalAlpha *= alpha;
    for (let i = 0; i < 4; i++) {
      const y0 = -88 + i * 19;
      c.beginPath();
      c.moveTo(side * spread * 0.16, y0 - 3);
      c.quadraticCurveTo(side * spread * 0.5, y0 - 13 - lift * 0.7, side * spread * (i === 3 ? 0.6 : 0.86), y0 - (i === 3 ? 9 : 4) - lift * 0.9);
      c.strokeStyle = "#6E93A6";
      c.lineWidth = 3;
      c.stroke();
    }
    c.restore();
  };
  text(-1, 116, 0, 1);
  text(1, 116, 0, 1);
  if (flip > 0 && flip < 1) {
    const angle = Math.PI * flip, reach = 116 * Math.cos(angle), lift = 46 * Math.sin(angle);
    leaf(Math.sign(reach) || 1, Math.max(4, Math.abs(reach)), lift, flip < 0.5 ? fade(c, 0, 0, reach, 0, "#DDEBEA", "#FFFFFF") : fade(c, 0, 0, reach, 0, "#BFE3F2", "#F2FBFF"));
    if (Math.abs(reach) > 40) text(Math.sign(reach), Math.abs(reach), lift, 0.7);
  }
  trace(c, "#5F8799", 2, 0, -98, 0, -6);
  c.restore();
}

type CoinLook = [edge: string, side: string, light: string, face: string, rim: string];
const GOLD: CoinLook = ["#8A4E06", "#F0A925", "#FFE28A", "#FFD25A", "#C98512"];
function coin(c: Ctx, x: number, y: number, rx: number, h: number, [edge, body, light, face, rim]: CoinLook = GOLD, shine = 0) {
  const ry = rx * 0.34;
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI);
  c.lineTo(x - rx, y - h);
  c.ellipse(x, y - h, rx, ry, 0, Math.PI, 0, true);
  c.closePath();
  c.fillStyle = fade(c, x - rx, 0, x + rx, 0, edge, body, light, body, edge);
  c.fill();
  for (let i = -5; i <= 5; i++) {
    const a = i / 5.6, drop = ry * Math.sqrt(1 - a * a);
    trace(c, `${edge}66`, 1.3, x + a * rx, y - h + drop + 2, x + a * rx, y + drop - 1);
  }
  oval(c, x, y - h, rx, ry, rim);
  oval(c, x, y - h - 1.4, rx * 0.97, ry * 0.95, fade(c, x - rx, 0, x + rx, 0, face, light, face));
  c.save();
  c.translate(x, y - h - 1.4);
  c.scale(1, 0.34);
  c.strokeStyle = rim;
  c.lineWidth = rx * 0.055;
  c.beginPath();
  c.arc(0, 0, rx * 0.74, 0, TAU);
  c.stroke();
  const u = rx * 0.17;
  c.lineWidth = rx * 0.1;
  c.beginPath();
  c.moveTo(-u, -u * 2);
  c.lineTo(-u, u * 2);
  c.moveTo(-u, -u * 2);
  c.bezierCurveTo(u * 2, -u * 2.3, u * 2, 0, -u, 0);
  c.bezierCurveTo(u * 2.6, 0, u * 2.6, u * 2.3, -u, u * 2);
  c.moveTo(0, -u * 2.8);
  c.lineTo(0, u * 2.8);
  c.stroke();
  c.restore();
  if (shine) { c.save(); c.globalAlpha *= shine; oval(c, x, y - h, rx, ry, "#FFFFFF"); c.restore(); }
}
function sparkle(c: Ctx, x: number, y: number, r: number, color: string) {
  if (r <= 0.5) return;
  c.beginPath();
  c.moveTo(x, y - r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.quadraticCurveTo(x, y, x, y + r);
  c.quadraticCurveTo(x, y, x - r, y);
  c.quadraticCurveTo(x, y, x, y - r);
  c.fillStyle = color;
  c.fill();
}

/** Columns that climb from left to right and hold exactly `total` coins. */
function coinColumns(total: number) {
  let columns = 1;
  while (columns < 6 && (columns + 1) * (columns + 2) / 2 <= total) columns++;
  const heights = Array.from({ length: columns }, (_, i) => i + 1);
  let left = total - columns * (columns + 1) / 2;
  for (let i = columns - 1; left > 0; i = i ? i - 1 : columns - 1) { heights[i]++; left--; }
  return heights.sort((a, b) => a - b);
}
/** Gold coins drop on in order; `waiting` shows the places still to be filled. */
function coins(s: Stage, x: number, y: number, width: number, height: number, total: number, landed: number, waiting = false) {
  const { c } = s, heights = coinColumns(total), most = Math.max(...heights);
  const gap = Math.min(width / heights.length, 128), rx = Math.min(58, gap * 0.465);
  const h = Math.min(rx * 0.56, Math.max(5, (height - rx * 0.7) / most));
  const start = x - (heights.length - 1) * gap / 2;
  oval(c, x, y + rx * 0.2, gap * heights.length * 0.54, rx * 0.46, s.dark ? "#00000059" : "#00000018");
  const grey = mix(mix(s.bg, s.ink, s.dark ? 0.26 : 0.18), "#D9971E", 0.3);
  const blank: CoinLook = [mix(grey, s.bg, 0.6), mix(grey, s.bg, 0.25), grey, mix(grey, s.bg, 0.12), mix(grey, s.bg, 0.5)];
  let index = 0;
  heights.forEach((count, col) => {
    for (let i = 0; i < count; i++, index++) {
      const local = landed - index, px = start + col * gap, py = y - i * h;
      if (local < 1 && waiting) coin(c, px, py, rx, h, blank);
      if (local <= 0) continue;
      const drop = clamp(local) ** 2;
      c.save();
      c.globalAlpha *= clamp(local * 4);
      coin(c, px, py - 110 * (1 - drop), rx, h, GOLD, 0.55 * clamp(1 - Math.abs(local - 1) * 2));
      c.restore();
    }
  });
}

function clock(s: Stage, x: number, y: number, r: number, scene: ValueScene, q: number) {
  const { c, ink, primary, accent } = s;
  const amount = scene.parts?.amount ?? 0;
  const whole = /ชั่วโมง|ชม/u.test(scene.value) ? 12 : 60;
  const share = scene.parts && !scene.parts.head && amount > 0 && amount <= whole ? amount / whole : 0;
  oval(c, x, y + r + 16, r * 0.9, 12, "#00000040");
  oval(c, x, y, r + 11, r + 11, fade(c, x - r, y - r, x + r, y + r, mix(primary, "#FFFFFF", 0.35), primary, mix(primary, "#000000", 0.45)));
  oval(c, x, y, r, r, mix(s.bg, primary, 0.12));
  if (share) {
    c.beginPath();
    c.moveTo(x, y);
    c.arc(x, y, r - 10, -Math.PI / 2, -Math.PI / 2 + TAU * share * q);
    c.closePath();
    c.fillStyle = `${accent}66`;
    c.fill();
  }
  for (let i = 0; i < 12; i++) {
    const a = i * TAU / 12, inner = r - (i % 3 ? 20 : 27);
    trace(c, i % 3 ? `${ink}77` : ink, i % 3 ? 3 : 5, x + Math.sin(a) * inner, y - Math.cos(a) * inner, x + Math.sin(a) * (r - 12), y - Math.cos(a) * (r - 12));
  }
  const a = TAU * (share || 0.72) * q;
  c.save();
  c.lineCap = "round";
  trace(c, `${ink}88`, 6, x, y, x, y - r * 0.5);
  trace(c, accent, 6, x, y, x + Math.sin(a) * r * 0.72, y - Math.cos(a) * r * 0.72);
  c.restore();
  oval(c, x, y, 9, 9, ink);
}

function calendar(s: Stage, x: number, y: number, w: number, h: number, days: number, q: number) {
  const { c, primary, accent, ink } = s;
  const cols = days <= 5 ? days : days <= 10 ? 5 : 7, rows = Math.ceil(days / cols);
  box(c, x - w / 2, y, w, h, 20, mix(s.bg, ink, 0.1), `${ink}55`, 2);
  box(c, x - w / 2, y, w, 40, [20, 20, 0, 0] as unknown as number, primary);
  for (const side of [-1, 1]) box(c, x + side * w * 0.27 - 5, y - 13, 10, 30, 5, ink);
  const cell = Math.min((w - 36) / cols, (h - 62) / rows), left = x - cols * cell / 2;
  for (let i = 0; i < days; i++) {
    const cx = left + (i % cols + 0.5) * cell, cy = y + 52 + (Math.floor(i / cols) + 0.5) * cell, on = out(q * days - i);
    box(c, cx - cell * 0.4, cy - cell * 0.4, cell * 0.8, cell * 0.8, cell * 0.2, `${ink}14`);
    if (on) { c.save(); c.globalAlpha *= on; box(c, cx - cell * 0.4, cy - cell * 0.4, cell * 0.8, cell * 0.8, cell * 0.2, accent); c.restore(); tick(c, cx, cy, cell * 0.36, inkFor(accent), Math.max(2.5, cell * 0.07), on); }
  }
}

function tiles(s: Stage, x: number, y: number, w: number, h: number, total: number, q: number, person: boolean) {
  const { c, primary, accent, ink } = s;
  let cols = 1;
  while (Math.ceil(total / cols) * (w / cols) > h && cols < 14) cols++;
  cols = Math.min(cols, total);
  const rows = Math.ceil(total / cols), cell = Math.min(w / cols, h / rows, 92);
  for (let i = 0; i < total; i++) {
    const row = Math.floor(i / cols), inRow = row === rows - 1 ? total - row * cols : cols;
    const cx = x + (i % cols - (inRow - 1) / 2) * cell, cy = y + h / 2 + (row - (rows - 1) / 2) * cell, on = pop(q * (total + 1) - i), size = cell * 0.76;
    if (person) {
      c.save(); c.globalAlpha *= 0.16; oval(c, cx, cy - size * 0.24, size * 0.2, size * 0.2, ink); box(c, cx - size * 0.32, cy + size * 0.02, size * 0.64, size * 0.44, size * 0.22, ink); c.restore();
    } else box(c, cx - size / 2, cy - size / 2, size, size, size * 0.24, `${ink}12`, `${ink}2A`, 1.4);
    if (q * (total + 1) <= i) continue;
    c.save();
    c.translate(cx, cy);
    c.scale(on, on);
    const fill = fade(c, 0, -size / 2, 0, size / 2, mix(i % 5 === 4 ? accent : primary, "#FFFFFF", 0.3), i % 5 === 4 ? accent : primary);
    if (person) { oval(c, 0, -size * 0.24, size * 0.2, size * 0.2, fill); box(c, -size * 0.32, size * 0.02, size * 0.64, size * 0.44, size * 0.22, fill); }
    else box(c, -size / 2, -size / 2, size, size, size * 0.24, fill);
    c.restore();
  }
}

function trendBars(s: Stage, x: number, y: number, w: number, h: number, up: boolean, q: number) {
  const { c, primary, accent, ink } = s, n = 6, gap = w / n;
  trace(c, `${ink}44`, 2, x - w / 2 - 8, y + h, x + w / 2 + 8, y + h);
  const height = (i: number) => h * (0.26 + 0.6 * ((up ? i : n - 1 - i) / (n - 1)) ** 1.35);
  for (let i = 0; i < n; i++) {
    const grown = out(q * (n + 1.5) / 2 - i * 0.42), bar = height(i) * grown;
    if (bar < 1) continue;
    const last = i === n - 1, left = x - w / 2 + gap * (i + 0.5) - gap * 0.31;
    box(c, left, y + h - bar, gap * 0.62, bar, Math.min(10, bar / 2), last ? fade(c, 0, y + h - bar, 0, y + h, mix(accent, "#FFFFFF", 0.25), accent) : fade(c, 0, y + h - bar, 0, y + h, primary, `${primary}55`));
  }
  const points = Array.from({ length: n }, (_, i) => [x - w / 2 + gap * (i + 0.5), y + h - height(i) - 24]);
  const reach = smooth((q - 0.25) / 0.75) * (n - 1);
  if (reach <= 0) return;
  const xy: number[] = [];
  points.forEach(([px, py], i) => {
    if (i <= reach) xy.push(px, py);
    else if (i - 1 < reach) { const f = reach - i + 1, [a, b] = points[i - 1]; xy.push(a + (px - a) * f, b + (py - b) * f); }
  });
  if (xy.length < 4) return;
  c.save();
  c.lineCap = "round";
  c.lineJoin = "round";
  trace(c, ink, 6, ...xy);
  const [ax, ay, bx, by] = xy.slice(-4), angle = Math.atan2(by - ay, bx - ax);
  c.translate(bx, by);
  c.rotate(angle);
  shape(c, ink, 17, 0, -9, -13, -9, 13);
  c.restore();
}

function waves(s: Stage, y: number, h: number, q: number) {
  const { c, primary, accent } = s;
  c.save();
  c.lineCap = "round";
  for (let k = 0; k < 5; k++) {
    c.beginPath();
    const reach = 540 * out(q * 1.4 - k * 0.08);
    for (let x = 0; x <= reach; x += 9) {
      const f = Math.sin(Math.PI * x / 540);
      const v = y + h / 2 + Math.sin(x / 62 + k * 0.55 + s.t * 0.9) * h * 0.36 * f * (1 - k * 0.13) + (k - 2) * 7 * f;
      if (x) c.lineTo(x, v); else c.moveTo(x, v);
    }
    c.strokeStyle = fade(c, 0, 0, 540, 0, `${primary}00`, k % 2 ? accent : primary, `${accent}00`);
    c.globalAlpha = 0.9 - k * 0.14;
    c.lineWidth = 4 - k * 0.5;
    c.stroke();
  }
  c.restore();
}

function numberProgress(s: Stage, spoken: number) {
  // The counter lands on the exact value while it is being said.
  const start = 0.2, end = Math.max(spoken + 0.3, start + 0.8);
  const x = clamp((s.t - start) / (end - start));
  return 1 - (1 - x) ** 1.5;
}

function valueScene(s: Stage, scene: ValueScene) {
  const { c, top, low, primary, accent, ink } = s;
  const said = s.at(scene.order.value, scene.order.count), noted = s.at(scene.order.value + 1, scene.order.count);
  const q = numberProgress(s, said), { parts, share } = scene;
  if (share && scene.art !== "battery") return ringScene(s, scene, q, noted);
  backdrop(s, low ? 470 : 400);
  const labelY = top + (low ? 34 : 78);
  let used = 0;
  enter(s, 0, () => { used = write(s, scene.label, 270, labelY, 452, low ? 38 : 44, { min: 26, max: 3 }); }, 14);
  const size = low ? 170 : scene.label ? 262 : 300, y = labelY + used / 2 + (low ? 92 : 148);
  const shown = parts && q < 1 ? countDigits(parts, parts.decimals || Math.abs(parts.amount) > 20 ? Math.max(q, 0.02) : Math.max(1, Math.ceil(q * Math.abs(parts.amount))) / Math.abs(parts.amount)) : parts?.digits ?? scene.value;
  const light = s.dark ? fade(c, 0, y - size * 0.4, 0, y + size * 0.4, "#FFFFFF", mix("#FFFFFF", primary, 0.28)) : ink;
  let numberBottom = y + size * 0.4;
  if (parts && !s.glass) {
    // Digits and unit share a baseline; the unit is a little under half the digits.
    c.font = `800 100px ${s.font}`;
    const widest = Math.max(...[parts.digits, parts.digits.replace(/[0-9]/g, "0")].map(text => c.measureText(text).width)) / 100;
    // The number grows from the middle: its slot widens with the count.
    const reach = Math.abs(parts.amount) >= 10 && !parts.decimals ? (1 + Math.log10(Math.max(1, q * Math.abs(parts.amount)))) / (1 + Math.log10(Math.abs(parts.amount))) : 1;
    const digits = q < 1 ? widest * reach : c.measureText(parts.digits).width / 100;
    c.font = `700 100px ${s.font}`;
    const unit = parts.unit ? c.measureText(parts.unit).width / 100 : 0;
    const stacked = Boolean(parts.unit) && widest > 2.4, ratio = !parts.unit || stacked ? 0 : widest > 1.8 ? 0.5 : 0.44, gap = ratio && !/^%/.test(parts.unit) ? 0.09 : ratio ? 0.02 : 0;
    const f = Math.min(size, 456 / (widest + unit * ratio + gap));
    const width = f * (digits + unit * ratio + gap), left = 270 - width / 2, base = y + f * 0.36;
    if (parts.head) write(s, parts.head, 270, y - f * 0.36 - 24, 400, 42, { ink: mix(ink, primary, 0.42) });
    c.save();
    c.shadowColor = s.dark ? `${primary}88` : "#00000022";
    c.shadowBlur = 34;
    c.textBaseline = "alphabetic";
    c.textAlign = stacked ? "center" : "right";
    c.fillStyle = light;
    c.font = `800 ${f}px ${s.font}`;
    c.fillText(shown, stacked ? 270 : left + f * digits, base);
    c.restore();
    c.textBaseline = "alphabetic";
    c.textAlign = "left";
    c.fillStyle = s.dark ? mix("#FFFFFF", primary, 0.42) : mix(ink, primary, 0.3);
    const small = stacked ? Math.max(low ? 40 : 56, f * 0.42) : f * ratio;
    c.font = `700 ${small}px ${s.font}`;
    if (stacked) {
      c.textAlign = "center";
      c.fillText(parts.unit, 270, base + small * 1.18);
    } else if (parts.unit) c.fillText(parts.unit, left + f * (digits + gap), base);
    numberBottom = stacked ? base + small * 1.3 : base;
  } else {
    const text = parts ? scene.value.replace(parts.digits, shown) : scene.value;
    const l = layout(c, s.font, scene.value, 452, Math.min(size, parts ? 168 : 128), 44, 800, 2);
    const block = l.rows.length * l.size * 1.2, middle = l.rows.length > 1 ? labelY + used / 2 + block / 2 + (low ? 10 : 28) : y - (low ? 0 : 24);
    c.save();
    c.shadowColor = s.dark ? `${primary}88` : "#00000022";
    c.shadowBlur = 30;
    if (parts || s.t >= said) write(s, text, 270, middle, 452, l.size, { min: Math.min(44, l.size), weight: 800, ink: light, lead: 1.2 });
    c.restore();
    numberBottom = middle + block / 2 - l.size * 0.18;
  }
  let artTop = numberBottom + (low ? 26 : 40);
  if (scene.note) {
    const noteStyle = [low ? 30 : 36, low ? 24 : 26] as const, l = layout(c, s.font, scene.note, 448, ...noteStyle, 600, 3);
    const tall = l.rows.length * l.size * 1.32;
    enter(s, noted, () => { write(s, scene.note, 270, artTop + tall / 2 - 8, 448, noteStyle[0], { min: noteStyle[1], weight: 600, max: 3, ink: mix(ink, primary, 0.2) }); });
    artTop += tall + 16;
  } else {
    const w = 118 * out(q * 1.6);
    box(c, 270 - w / 2, artTop - 8, w, 7, 3.5, accent);
    artTop += 22;
  }
  const h = BOTTOM - artTop, mid = artTop + h / 2, whole = parts ? Math.round(parts.amount) : 0;
  if (h < 96) return;
  if (scene.art === "books") {
    // The book being read stays on top; every finished one slides in under it.
    const under = whole - 1, room = h - 104, thick = Math.min(34, room / Math.max(1, under)), read = Math.max(1, Math.ceil(q * whole));
    const covers = [primary, "#E9F6FB", accent, mix(primary, s.bg, 0.45), mix(accent, "#FFFFFF", 0.45), mix(primary, "#FFFFFF", 0.4)];
    const step = clamp(q * whole - (read - 1)) , settle = read > 1 ? out(step * 1.8) : 1;
    const lifted = (read - 2 + settle) * thick * (read > 1 ? 1 : 0);
    oval(c, 270, BOTTOM + 3, 186, 13, "#00000066");
    for (let i = 0; i < read - 1; i++) {
      const newest = i === read - 2, slide = newest ? 1 - settle : 0, w = 268 + (i * 37) % 46;
      c.save();
      c.globalAlpha *= 1 - slide;
      closedBook(s, 270 - w / 2 + ((i * 29) % 26 - 13) + (i % 2 ? 1 : -1) * 190 * slide, BOTTOM - (i + 1) * thick, w, thick - 2, covers[i % covers.length], i);
      c.restore();
    }
    openBook(s, 270, BOTTOM - Math.max(0, lifted) - 6, 1.02, read > 1 ? step : 0);
  } else if (scene.art === "pages") {
    const k = Math.min(1.75, h / 124), turns = parts ? Math.min(6, Math.max(2, whole / 7)) : 4;
    oval(c, 270, BOTTOM + 4, 150 * k, 12, "#00000066");
    openBook(s, 270, BOTTOM - 8 * k, k, q < 1 ? (q * turns) % 1 : 0);
  } else if (scene.art === "coins") {
    coins(s, 270, BOTTOM - 16, 430, h - 10, 15, q * 15);
  } else if (scene.art === "clock") clock(s, 270, mid, Math.min(120, h / 2 - 14), scene, q);
  else if (scene.art === "days") calendar(s, 270, artTop + 14, Math.min(420, h * 1.8), h - 14, whole, q);
  else if (scene.art === "tiles") tiles(s, 270, artTop, 440, h, whole, q, /(?:คน|ราย|ท่าน)$/u.test(scene.value));
  else if (scene.art === "trend") trendBars(s, 270, artTop + 6, 400, h - 6, scene.trend === "up", q);
  else if (scene.art === "battery") {
    const bh = Math.min(150, h - 20), bw = 330, x = 262 - bw / 2, y0 = mid - bh / 2;
    box(c, x, y0, bw, bh, 26, `${ink}10`, ink, 7);
    box(c, x + bw + 8, mid - 28, 15, 56, 6, ink);
    const w = (bw - 32) * share!.part * q;
    if (w > 2) box(c, x + 16, y0 + 16, w, bh - 32, Math.min(14, w / 2), fade(c, x, 0, x + bw, 0, primary, accent));
  } else waves(s, artTop, Math.min(h, 220), Math.max(q, 0.35));
}

function ringScene(s: Stage, scene: ValueScene, q: number, noted: number) {
  const { c, top, low, primary, accent, ink, dark } = s, share = scene.share!;
  // A closing phrase gets its own line in the panel, so the dial gives up some room.
  const extra = scene.note ? (low ? 52 : 78) : 0, r = (low ? 118 : 156) - extra * 0.32, labelY = top + (low ? 26 : 74) - extra * 0.3;
  const cy = labelY + (low ? 60 : 86) + r;
  backdrop(s, cy);
  const size = Math.min(low ? 50 : 66, 392 / share.cells - 12), rowY = cy + r + (low ? 62 : 98) - extra * 0.18, noteY = rowY + size / 2 + extra * 0.62;
  if (s.glass) panel(s, 34, labelY - (low ? 40 : 58), 472, rowY + size / 2 + extra + (low ? 22 : 34) - labelY + (low ? 40 : 58), 40);
  enter(s, 0, () => { write(s, scene.label, 270, labelY + (low ? 0 : 6), 424, low ? 34 : 42, { min: 25 }); }, 14);
  const fill = share.part * q, start = -Math.PI / 2;
  // Fine scale around the dial: one mark for every two percent.
  for (let i = 0; i < 50; i++) {
    const a = start + TAU * i / 50, lit = i / 50 < fill - 1e-6, inner = r + 22, len = i % 5 ? 6 : 12;
    trace(c, lit ? accent : `${ink}2E`, i % 5 ? 2 : 3, 270 + Math.cos(a) * inner, cy + Math.sin(a) * inner, 270 + Math.cos(a) * (inner + len), cy + Math.sin(a) * (inner + len));
  }
  c.save();
  c.lineCap = "round";
  c.beginPath();
  c.arc(270, cy, r, 0, TAU);
  c.strokeStyle = dark ? `${primary}38` : `${primary}2E`;
  c.lineWidth = 24;
  c.stroke();
  glow(c, 270, cy, r * 0.96, r * 0.96, primary, dark ? 0.32 : 0.1);
  if (fill > 0.002) {
    c.shadowColor = dark ? `${accent}AA` : "transparent";
    c.shadowBlur = 22;
    c.beginPath();
    c.arc(270, cy, r, start, start + TAU * Math.min(0.9999, fill));
    c.strokeStyle = fade(c, 270 - r, cy + r, 270 + r, cy - r, primary, mix(primary, accent, 0.5), accent);
    c.lineWidth = 24;
    c.stroke();
    c.shadowBlur = 0;
    const a = start + TAU * fill;
    oval(c, 270 + Math.cos(a) * r, cy + Math.sin(a) * r, 7, 7, "#FFFFFF");
  }
  c.restore();
  const { parts } = scene;
  const landed = 1 + 0.06 * Math.sin(Math.PI * clamp((q - 0.86) / 0.14));
  c.save();
  c.translate(270, cy + 4);
  c.scale(landed, landed);
  if (parts) {
    c.font = `800 100px ${s.font}`;
    const f = Math.min(low ? 84 : 116, (r * 2 - 58) * 100 / c.measureText(scene.value).width);
    write({ ...s }, scene.value.replace(parts.digits, countDigits(parts, q)), 0, 0, r * 2 - 40, f, { min: Math.min(30, f), weight: 800, max: 1 });
  } else {
    // "3 จาก 5 ข้อ": the first number leads, the whole sits under it.
    const cut = scene.value.search(/จาก|ใน/u), first = scene.value.slice(0, cut).trim(), rest = scene.value.slice(cut).trim();
    write(s, first, 0, -r * 0.16, r * 1.5, low ? 92 : 128, { min: 40, weight: 800, max: 1 });
    write(s, rest, 0, r * 0.44, r * 1.4, low ? 30 : 38, { min: 24, weight: 600, max: 1, ink: mix(ink, accent, 0.45) });
  }
  c.restore();
  const gap = size + 14, left = 270 - (share.cells - 1) * gap / 2;
  for (let i = 0; i < share.cells; i++) {
    const x = left + i * gap, full = clamp(share.filled - i), on = smooth((fill * share.cells - i) / Math.max(0.15, full || 1));
    box(c, x - size / 2, rowY - size / 2, size, size, size * 0.27, `${ink}0F`, full ? `${accent}AA` : `${ink}44`, 2);
    if (!full || !on) continue;
    c.save();
    c.beginPath();
    c.roundRect(x - size / 2, rowY - size / 2, size, size, size * 0.27);
    c.clip();
    c.fillStyle = fade(c, 0, rowY - size / 2, 0, rowY + size / 2, mix(primary, accent, 0.65), primary);
    c.fillRect(x - size / 2, rowY - size / 2, size * full * on, size);
    c.restore();
    box(c, x - size / 2, rowY - size / 2, size, size, size * 0.27, undefined, accent, 2.4);
    if (share.done && full >= 1) tick(c, x, rowY, size * 0.58, "#FFFFFF", size * 0.11, clamp((on - 0.5) * 2));
  }
  if (scene.note) enter(s, noted, () => { write(s, scene.note, 270, noteY, 424, low ? 28 : 32, { min: 24, weight: 600 }); });
}

function priceTag(s: Stage, x: number, y: number, k: number, angle: number, arrow: number, lower: boolean) {
  const { c, accent, bg } = s, hole = inkFor(accent) === "#000000" ? mix(bg, "#000000", 0.4) : "#FFFFFF";
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.scale(k, k);
  trace(c, `${s.ink}AA`, 2.4, 0, -70, 0, 46);
  c.save();
  c.shadowColor = "#00000066";
  c.shadowBlur = 22;
  c.shadowOffsetY = 12;
  c.lineJoin = "round";
  const body = [0, 14, 74, 66, 74, 196, -74, 196, -74, 66];
  shape(c, mix(accent, "#000000", 0.35), ...body.map((n, i) => i % 2 ? n + 7 : n + 5));
  c.restore();
  shape(c, fade(c, -74, 14, 74, 196, mix(accent, "#FFFFFF", 0.35), accent, mix(accent, "#000000", 0.14)), ...body);
  oval(c, 0, 50, 13, 13, hole);
  oval(c, 0, 50, 6, 6, "#FFFFFF");
  for (let i = 0, bx = -50; bx < 48; i++) {
    const w = [3, 2, 5, 2, 4, 2, 3, 6][i % 8];
    c.fillStyle = hole;
    c.fillRect(bx, 152, w, 28);
    bx += w + [3, 4, 2, 3][i % 4];
  }
  if (arrow > 0) {
    const dir = lower ? 1 : -1, ex = -44 + 82 * arrow, ey = 106 + dir * (-18 + 38 * arrow);
    c.lineCap = "round";
    c.lineJoin = "round";
    trace(c, hole, 8, -44, 106 - dir * 18, ex, ey);
    trace(c, hole, 8, ex - 20, ey - dir * 1, ex, ey, ex - 9, ey - dir * 19);
  }
  c.restore();
}

function priceScene(s: Stage, scene: PriceScene) {
  const { c, top, low, primary, accent, ink, dark } = s;
  const from = s.at(scene.title ? 1 : 0, scene.title ? 3 : 2), to = s.at(scene.title ? 2 : 1, scene.title ? 3 : 2);
  const now = (s.t - to) / 0.45, both = (s.t - Math.max(from, to)) / 0.45, settled = smooth(both);
  const zoom = 1 - settled, k = (low ? 0.66 : scene.title ? 0.84 : 1.08) * (1 + (low ? 0.1 : 0.28) * zoom);
  // The old price waits in the middle and makes room when the new one is said.
  const shift = (low ? 56 : 78) * zoom;
  const tagTop = top + (low ? -14 : scene.title ? 78 : 14) + shift, cardY = tagTop + 214 * k + 22;
  backdrop(s, cardY + 130);
  if (scene.title) enter(s, 0, () => { write(s, scene.title, 270, top + (low ? 6 : 40), 452, 38, { min: 26 }); }, 12);
  const sway = 0.24 * Math.exp(-s.t * 0.75) * Math.cos(s.t * 3.4) + (now > 0 ? 0.1 * Math.exp(-(s.t - to) * 2.6) * Math.sin((s.t - to) * 7) : 0);
  if (scene.baht) priceTag(s, 270, tagTop, k, sway, smooth((s.t - to - 0.1) / 0.5), scene.lower);
  else {
    const r = 74 * k, y = tagTop + 116 * k, d = scene.lower ? 1 : -1;
    oval(c, 270, y, r + 12, r + 12, `${accent}26`);
    oval(c, 270, y, r, r, fade(c, 270 - r, y - r, 270 + r, y + r, mix(accent, "#FFFFFF", 0.35), accent));
    c.save(); c.lineCap = "round"; c.lineJoin = "round";
    const mark = inkFor(accent), reach = 0.35 + 0.65 * settled;
    trace(c, mark, 12 * k, 270, y - d * 36 * k * reach, 270, y + d * 36 * k * reach);
    trace(c, mark, 12 * k, 270 - 26 * k, y + d * (36 * reach - 26) * k, 270, y + d * 36 * k * reach, 270 + 26 * k, y + d * (36 * reach - 26) * k);
    c.restore();
  }
  const oldH = low ? 116 : 138, newH = low ? 172 : 222;
  enter(s, from, () => {
    const grown = 1 + 0.09 * zoom;
    c.translate(270, cardY);
    c.scale(grown, grown);
    c.translate(-270, -cardY);
    panel(s, 42, cardY, 456, oldH, 28);
    const amountY = cardY + oldH * (scene.before.label ? 0.64 : 0.5);
    c.save();
    c.globalAlpha *= 1 - 0.3 * (scene.lower ? settled : 0);
    write(s, scene.before.label, 270, cardY + oldH * 0.26, 400, 30, { min: 24, weight: 600, max: 1, ink: mix(ink, s.bg, 0.14) });
    write(s, [scene.before.value, scene.before.note].filter(Boolean).join(" "), 270, amountY, 408, low ? 56 : 68, { min: 34, weight: 800, max: 1 });
    c.restore();
    if (scene.lower && both > 0) {
      c.font = `700 ${low ? 56 : 68}px ${s.font}`;
      const half = Math.min(214, c.measureText(scene.before.value).width / 2 + 16), reach = smooth(both / 0.9);
      c.save();
      c.lineCap = "round";
      trace(c, "#FF4D5E", 8, 270 - half, amountY + 9, 270 - half + 2 * half * reach, amountY + 9 - 18 * reach);
      c.restore();
    }
  });
  if (now <= 0) return;
  // Said before the old price, the new one first stands in its place.
  const y = cardY + (oldH + 20) * (to < from ? settled : 1), grown = pop(now / 1.1);
  c.save();
  c.globalAlpha *= clamp(now * 3);
  c.translate(270, y + newH / 2 + 40 * (1 - out(now)));
  c.scale(0.86 + 0.14 * grown, 0.86 + 0.14 * grown);
  c.translate(-270, -(y + newH / 2));
  glow(c, 270, y + newH / 2, 330, 220, accent, dark ? 0.5 : 0.25);
  c.save();
  c.shadowColor = dark ? `${accent}77` : "#00000026";
  c.shadowBlur = 36;
  const paper = dark ? mix("#FFFFFF", accent, 0.12) : mix(primary, "#000000", 0.25);
  box(c, 34, y, 472, newH, 34, dark ? fade(c, 0, y, 0, y + newH, "#FFFFFF", paper) : paper, accent, 4);
  c.restore();
  const face = inkFor(paper) === "#000000" ? mix(s.bg, "#000000", 0.2) : "#FFFFFF";
  const readable = inkFor(face) === "#FFFFFF" || !dark ? face : "#0B1220";
  write(s, scene.after.label, 270, y + newH * 0.24, 412, low ? 32 : 38, { min: 26, weight: 700, max: 1, ink: readable });
  write(s, [scene.after.value, scene.after.note].filter(Boolean).join(" "), 270, y + newH * 0.62, 424, low ? 98 : 124, { min: 40, weight: 800, max: 1, ink: readable });
  c.restore();
  const burst = clamp(now / 1.3);
  if (burst < 1) for (let i = 0; i < 10; i++) {
    const a = TAU * i / 10 + 0.3, d = 150 + 120 * out(burst), x = 270 + Math.cos(a) * d * 1.25, v = y + newH / 2 + Math.sin(a) * d * 0.72;
    c.save();
    c.globalAlpha *= 1 - burst;
    c.lineCap = "round";
    trace(c, i % 2 ? accent : ink, 5, x, v, x + Math.cos(a) * 18, v + Math.sin(a) * 14);
    c.restore();
  }
}

/** A stand whose arm folds onto its base, with the holder flat against the arm. */
function foldingStand(s: Stage, color: string, open: number) {
  const { c } = s, light = mix(color, "#FFFFFF", 0.62), deep = mix(s.bg, "#000000", 0.35);
  const angle = (1 - open) * 1.36, reach = 130 - 34 * (1 - open);
  oval(c, 0, 126, 104, 9, "#00000055");
  box(c, -92, 100, 190, 20, 10, fade(c, -92, 0, 98, 0, light, color, mix(color, "#000000", 0.18)));
  c.save();
  c.translate(-68, 100);
  c.save();
  c.rotate(angle);
  box(c, -9, -reach - 6, 18, reach + 10, 6, fade(c, -9, 0, 9, 0, "#FFFFFF", light));
  c.restore();
  // The phone stays level while the arm goes down, and rests on the base when folded.
  c.translate(Math.sin(angle) * reach, Math.min(-Math.cos(angle) * reach, -34));
  c.rotate(-0.24 * open);
  const k = 0.62 + 0.38 * open;
  c.scale(k, k);
  c.translate(-24 * (1 - open), 0);
  box(c, -8, -48, 146, 98, 14, color);
  box(c, 4, -37, 122, 76, 9, deep);
  oval(c, 65, 1, 15, 15, light);
  oval(c, 65, 1, 8, 8, color);
  for (const x of [20, 94]) box(c, x, 30, 17, 32, 5, "#FFFFFF");
  c.restore();
  oval(c, -68, 100, 14, 14, light);
  oval(c, -68, 100, 7, 7, deep);
}

/** Names such as "แบบปรับสูง" point back to the thing the other side already named. */
const POINTS_BACK = /^(?:แบบ|รุ่น|อัน|ตัว(?:เล็ก|ใหญ่|ที่|นี้)|สี|ไซซ์|ไซส์|ขนาด|ชนิด)/u;
function versusSubjects(scene: VersusScene): Parameters<typeof paintAction>[1][] {
  const find = (text: string) => /ขาตั้ง/u.test(text) ? "stand" as const : motionSubject("product", text);
  const own = [scene.left, scene.right].map(side => find(side.text)), shared = find(scene.title);
  const left = own[0] ?? shared ?? (POINTS_BACK.test(scene.left.name) ? own[1] : undefined);
  const right = own[1] ?? shared ?? (POINTS_BACK.test(scene.right.name) ? own[0] : undefined);
  return left && right ? [left, right] : [];
}

function versusScene(s: Stage, scene: VersusScene) {
  const { c, top, low, primary, accent, ink, dark } = s;
  const shift = scene.title ? 1 : 0, from = s.at(shift, 2 + shift), to = s.at(1 + shift, 2 + shift);
  const subjects = versusSubjects(scene), art = subjects.length > 0;
  const head = low ? 22 : scene.title ? 128 : 66, room = BOTTOM - top - head - 4;
  const h = art ? room : Math.min(room, 452), y = top + head + (room - h) * 0.42;
  backdrop(s, y + h * 0.4);
  if (scene.title) enter(s, 0, () => { write(s, scene.title, 270, top + (low ? -8 : 58) + (room - h) * 0.3, 460, 44, { min: 26 }); }, 12);
  const isAmount = (reason: string) => /^[^0-9๐-๙]{0,8}[0-9๐-๙][0-9๐-๙,.]*\s*\S{0,10}$/u.test(reason);
  // The two sides are peers, so they share one type size.
  const sides = [scene.left, scene.right];
  const aloneSize = Math.min(...sides.map(({ name }) => layout(c, s.font, name, 203, 42, 25, 700, 5).size));
  const nameMax = art ? 2 : 4, nameSize = Math.min(...sides.map(({ name }) => layout(c, s.font, name, 211, art ? 34 : 42, 24, 700, nameMax).size));
  const reasonMax = (reason: string) => isAmount(reason) ? 1 : art ? 3 : 4;
  const fits = sides.map(({ reason }) => reason ? layout(c, s.font, reason, 187, isAmount(reason) ? 58 : art ? 31 : 38, 23, 700, reasonMax(reason)).size : Infinity);
  const plain = Math.min(...fits.filter((_, i) => !isAmount(sides[i].reason)));
  const reasonSize = sides.map(({ reason }, i) => isAmount(reason) ? Math.min(fits[i], plain * 1.5, ...fits.filter((_, j) => isAmount(sides[j].reason))) : plain);
  const second = chroma(accent) > 40 && accent !== primary ? accent : mix(primary, ink, 0.55);
  const later = to < from ? 0 : 1, turn = Math.max(from, to);
  sides.forEach((sideCopy, i) => {
    const color = i ? primary : second, start = i ? to : from, x = 28 + i * 247, w = 237, cx = x + w / 2;
    // The side being spoken about leads; both are at full strength once both are said.
    const active = i === later ? smooth((s.t - turn) / 0.35) : 1 - 0.3 * smooth((s.t - turn) / 0.3) + 0.3 * smooth((s.t - turn - 1.1) / 0.5);
    const shown = i === later ? 0.3 + 0.7 * active : active;
    const { name, reason, text } = sideCopy;
    c.save();
    c.globalAlpha *= out((s.t - (i === later ? 0.12 : 0)) / 0.4);
    c.save();
    c.shadowColor = dark ? "#00000066" : "#00000022";
    c.shadowBlur = 30;
    c.shadowOffsetY = 14;
    box(c, x, y, w, h, 28, dark ? mix(mix(s.bg, "#000000", 0.25), ember(color), 0.1) : mix(s.bg, color, 0.1));
    c.restore();
    box(c, x, y, w, h, 28, fade(c, 0, y, 0, y + h, `${ember(color)}1F`, `${ember(color)}0A`), color, 3);
    const artH = h * (art ? 0.56 : 0.5), artY = y + artH * 0.54, life = clamp((s.t - start) / 1.6);
    c.save();
    c.beginPath();
    c.roundRect(x + 2, y + 2, w - 4, h - 4, 26);
    c.clip();
    glow(c, cx, artY, w * 0.62, artH * 0.6, ember(color), dark ? 0.4 : 0.2);
    if (art) {
      const subject = subjects[i], stand = subject === "stand";
      const k = stand ? Math.min(0.98, artH / 318) : Math.min(0.86, artH / 330);
      c.beginPath();
      c.rect(x, y, w, artH);
      c.clip();
      c.translate(cx, artY);
      c.scale(k, k);
      if (stand && /พับ/u.test(text)) {
        c.scale(1.12, 1.12);
        foldingStand(s, color, 1 - Math.sin(Math.PI * smooth(life)) * 0.92);
      } else {
        const rises = stand && /สูง|ยืด|ปรับ/u.test(text);
        c.translate(-270, -350);
        paintAction(c, rises ? "raise-stand" : subject, rises ? 0.08 + 0.7 * smooth(life) : 0.2 + 0.58 * smooth(life),
          { primary: color, accent: second, paper: mix(s.bg, "#000000", dark ? 0.35 : 0), ink }, text);
      }
    } else for (let k = 0; k < 5; k++) {
      c.beginPath();
      c.arc(i ? x + w : x, y, 58 + k * 44 + 16 * smooth(life), 0, TAU);
      c.strokeStyle = `${color}${["66", "4D", "33", "22", "14"][k]}`;
      c.lineWidth = 2.5;
      c.stroke();
    }
    c.restore();
    enter(s, start, () => {
      if (!reason && !art) write(s, name, cx, y + h / 2, w - 34, aloneSize, { min: Math.min(25, aloneSize), max: 5, lead: 1.28 });
      else write(s, name, cx, art ? y + artH + h * 0.095 : y + h * 0.27, w - 26, nameSize, { min: Math.min(24, nameSize), max: nameMax, lead: 1.24 });
    }, 10);
    if (reason) {
      // Without its own time, the reason follows the name at the pace of the voice.
      const pace = (i === later ? s.last - turn : turn - start) * name.length / Math.max(1, text.length);
      const spoken = Math.min(i === later ? s.last : Math.max(start, turn - 0.5), start + Math.min(1.6, Math.max(0.3, pace)));
      const ry = y + h * (art ? 0.75 : 0.52), rh = y + h - 14 - ry;
      enter(s, spoken, () => {
        box(c, x + 14, ry, w - 28, rh, 18, color);
        write(s, reason, cx, ry + rh / 2 + 1, w - 50, reasonSize[i], { min: Math.min(23, reasonSize[i]), max: reasonMax(reason), weight: 700, ink: inkFor(color) === "#000000" ? "#0B1220" : "#FFFFFF", lead: 1.26 });
      }, 14);
    }
    // A veil dims the waiting side as one picture; plain transparency would show its insides.
    c.globalAlpha *= 1 - shown;
    box(c, x - 2, y - 2, w + 4, h + 4, 30, mix(s.bg, "#000000", dark ? 0.2 : 0));
    c.restore();
  });
}

function savingScene(s: Stage, scene: SavingScene) {
  const { c, top, low, ink, dark } = s;
  const { lines, goal, starts, count } = scene, n = lines.length;
  const said = starts.map(start => {
    const i = Math.floor(start), from = s.at(i, count);
    return start > i ? from + (s.at(i + 1, count) - from) * (start - i) : from;
  }), end = said[n - 1];
  const hue = chroma(s.accent) > chroma(s.primary) ? s.accent : s.primary;
  backdrop(s, low ? 520 : 430);
  const isAmount = (line: string) => /[0-9๐-๙]/u.test(line);
  const steps = lines.slice(0, -1), rowH = low ? 44 : 60;
  let y = top + (low ? 10 : 56);
  steps.forEach((line, i) => {
    enter(s, said[i], () => {
      const lead = isAmount(line);
      write(s, line, 270, y, 460, lead ? (low ? 38 : 50) : low ? 31 : 40, { min: 25, max: 1, weight: lead ? 700 : 600, ink: lead ? mix(hue, "#FFFFFF", dark ? 0.12 : 0) : ink });
    }, 14);
    y += rowH;
  });
  // The total climbs coin by coin and reaches the script's amount as it is said.
  const boxY = y - rowH * 0.5 + (low ? 8 : 18), boxH = low ? 150 : 178;
  const begin = said[Math.max(0, lines.findIndex(isAmount))] + 0.35, land = Math.max(begin + 0.6, end + 0.35);
  const target = Number(goal.parts.digits.replace(/[^0-9.]/gu, "")), total = scene.coins ?? 15;
  const step = target / total * 10 ** goal.parts.decimals;
  const runs = scene.coins ? Math.abs(step - Math.round(step)) < 1e-6 : target >= 100;
  const landed = s.t < begin ? 0 : Math.min(total, 1 + (total - 1) * clamp((s.t - begin) / (land - begin)) ** 0.9);
  const shown = out((s.t - (runs ? begin : end)) / 0.35), named = smooth((s.t - (runs ? land - 0.2 : end)) / 0.3);
  if (shown > 0) {
    const beat = 1 + 0.05 * Math.sin(Math.PI * clamp((s.t - land + 0.12) / 0.45)), mid = boxY + boxH / 2;
    c.save();
    c.globalAlpha *= shown;
    c.translate(270, mid);
    c.scale(beat, beat);
    c.translate(-270, -mid);
    glow(c, 270, mid, 330, 200, ember(hue), (dark ? 0.2 : 0.12) + 0.2 * named);
    box(c, 40, boxY, 460, boxH, 30, dark ? fade(c, 0, boxY, 0, boxY + boxH, mix(s.bg, ember(hue), 0.16), mix(s.bg, "#000000", 0.2)) : "#FFFFFF", hue, 4);
    const text = s.t >= land || !runs ? goal.value : goal.value.replace(goal.parts.digits, countDigits(goal.parts, Math.floor(landed) / total));
    c.font = `800 100px ${s.font}`;
    const size = Math.min(low ? 94 : 112, 41600 / c.measureText(goal.value).width);
    write(s, text, 270, boxY + boxH * (goal.label ? 0.52 + 0.12 * named : 0.52), 430, size, { min: Math.min(40, size), weight: 800, max: 1 });
    c.globalAlpha *= named;
    write(s, goal.label, 270, boxY + boxH * 0.235, 400, low ? 29 : 36, { min: 24, weight: 600, max: 1, ink: mix(ink, hue, 0.35) });
    c.restore();
  }
  const artTop = boxY + boxH + 40;
  coins(s, 270, BOTTOM - 18, 440, BOTTOM - 18 - artTop, total, landed, true);
  const cheer = clamp((s.t - land) / 0.7);
  if (cheer > 0) [[70, 0.06, 15], [468, 0.02, 19], [436, 0.3, 11], [108, 0.34, 10]].forEach(([x, dy, r], i) =>
    sparkle(c, x, artTop - 6 + dy * 220, r * pop(cheer * 1.6 - i * 0.12), i % 2 ? hue : "#FFFFFF"));
}

const draw = { value: valueScene, price: priceScene, versus: versusScene, saving: savingScene } as {
  [K in NumberScene["kind"]]: (s: Stage, scene: NumberScene) => void;
};

/** Paints a card that is about a number or a comparison. False when the card is about something else. */
export function paintStudyNumbers(c: Ctx, config: MotionTemplateConfig, p: number, shifted = false, durationMs?: number): boolean {
  const raw = config.props?.revealAtMs;
  // Only the two sides of a comparison can be said in the other order.
  const pair = raw?.length === 2 && config.props?.leftText && config.props.rightText;
  const times = raw?.length && raw.every((n, i) => Number.isFinite(n) && n >= 0 && (pair || !i || n >= raw[i - 1])) ? raw : undefined;
  const scene = times && config.props && readNumberScene(config.templateId, config.props);
  const brand = config.brandCi;
  if (!scene || !brand?.primaryColor || !brand.accentColor || !brand.backgroundColor) return false;
  const total = durationMs && durationMs > 0 ? durationMs / 1000 : 5, latest = Math.max(total * 0.4, total - HOLD - 0.45);
  const ink = inkFor(brand.backgroundColor);
  c.save();
  draw[scene.kind]({
    c, t: Math.min(clamp(p) * total, Math.max(total * 0.8, total - HOLD)),
    at: (i, count) => Math.min(latest, times.length === count ? times[i] / 1000
      : scene.kind === "value" ? 0 : count < 2 ? 0 : i * Math.min(latest, total * (scene.kind === "saving" ? 0.55 : 0.42)) / (count - 1)),
    last: latest,
    top: shifted ? 276 : 92, low: shifted,
    font: `'${brand.fontFamily}', 'Kanit', 'Noto Sans Thai', sans-serif`,
    bg: brand.backgroundColor, primary: brand.primaryColor, accent: brand.accentColor,
    ink: ink === "#FFFFFF" ? "#F8FAFC" : "#111827", dark: ink === "#FFFFFF",
    glass: config.themeId === "apple-bento-glass",
  }, scene);
  c.restore();
  return true;
}
