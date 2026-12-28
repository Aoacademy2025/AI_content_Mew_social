import type { MotionTemplateConfig } from "../lib/motion-broll-catalog";
import { isFirstLookText } from "../lib/look";
import { mixFrameColor as mix } from "../lib/motion-frames";
import { HELD_STEP_MS, noteStart, numberParts, readNumberScene, resultStart, savingLinesFrom, savingLineTimes, SIGN, type NumberScene, type PriceScene, type SavingScene, type ValueScene, type VersusScene } from "../lib/motion-number-scene";
import { motionQuantities, motionTextBoundaries } from "../lib/motion-text";
import { lineCuts } from "../lib/phrase-breaks";
import { inkFor } from "./ClipMotionArt";
import { paintAction } from "./MotionAction";
import { headlineHoldMs, versusPlace, versusSubjects, type VersusPlace } from "./number-scene-picture";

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
  /** Seconds since the card started, for the short flourish of a landing. */
  now: number;
  /** Length of the card in seconds. */
  total: number;
  /** When text number `i` of `count` is spoken. */
  said: (i: number, count: number) => number;
  /** When the statement about each side of a comparison is spoken. */
  statements?: readonly (number | undefined)[];
  /** Coins in the stack of an amount, 15 without a larger one near it. */
  pile?: number;
  /** When the phrase with the result of the card starts: the result is not readable before it. */
  result: number;
  /** Whether each of `count` texts has its own time from the voice. */
  timed: (count: number) => boolean;
  /** When that text may be on the card: never while the clip's headline is still over it. */
  at: (i: number, count: number) => number;
  /** When the headline over the card is gone, 0 without one. */
  held: number;
  /** 0 while the picture sits under the headline, 1 once it has the whole card. */
  free: number;
  /** Latest moment something may still arrive. */
  last: number;
  /** Latest moment a count may still run: the finished amount stands from here on, also on a very short card. */
  settle: number;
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
const luminance = (color: string) => [1, 3, 5].reduce((sum, i, k) => {
  const v = parseInt(color.slice(i, i + 2), 16) / 255;
  return sum + [0.2126, 0.7152, 0.0722][k] * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
}, 0);
/** The colour itself where it reads on the page, else as little ink as it needs. */
function legible(color: string, page: string, ink: string) {
  const contrast = (c: string) => { const [a, b] = [luminance(c), luminance(page)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
  for (let part = 0; part < 1; part += 0.1) if (contrast(mix(color, ink, part)) >= 4.5) return mix(color, ink, part);
  return ink;
}
const chroma = (color: string) => {
  const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  return Math.max(...rgb) - Math.min(...rgb);
};

const HOLD = 0.9;
/** What still moves once a counter is on its amount. */
const LANDED = 0.15;
const BOTTOM = 738;
/** First free height below a headline. */
const UNDER_TITLE = 296;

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

/** A long text at its smallest is still this large. */
const READABLE = 22;
/**
 * Balanced lines for a text that does not fit at its usual size: more lines if the place has them,
 * then a little smaller. Cuts stand between words and never inside an amount.
 */
function packed(c: Ctx, font: string, copy: string, width: number, min: number, heavy: number, max: number) {
  const breaks = lineCuts(copy), cuts = [0, ...breaks.map(({ index }) => index), copy.length];
  c.font = `${heavy} 100px ${font}`;
  const wide = cuts.map((a, i) => cuts.map((b, j) => j > i ? c.measureText(copy.slice(a, b).trim()).width : 0)), whole = wide[0][cuts.length - 1];
  const split = (n: number) => {
    // Least squares over every way to cut; a cut inside a phrase costs a little more.
    const cost = cuts.map((_, j) => j ? wide[0][j] ** 2 : 0), from: number[][] = [];
    let best = cost;
    for (let row = 1; row < n; row++) {
      const last: number[] = [];
      best = cuts.map((_, j) => {
        let least = Infinity;
        for (let i = row; i < j; i++) {
          const next = best[i] + wide[i][j] ** 2 + 0.24 * breaks[i - 1].cost * (whole / n) ** 2;
          if (next < least) { least = next; last[j] = i; }
        }
        return least;
      });
      from.push(last);
    }
    if (!Number.isFinite(best[cuts.length - 1])) return;
    const ends = [cuts.length - 1];
    for (let row = n - 2; row >= 0; row--) ends.unshift(from[row][ends[0]]);
    const starts = [0, ...ends.slice(0, -1)];
    return { rows: ends.map((end, i) => copy.slice(cuts[starts[i]], cuts[end]).trim()), size: Math.floor(100 * width / Math.max(...ends.map((end, i) => wide[starts[i]][end]))) };
  };
  const tries = Array.from({ length: max }, (_, i) => split(i + 2)).flatMap((found, i) => found ? [{ rows: found.rows, size: Math.min(found.size, i + 2 > max ? Math.min(min, READABLE) : min) }] : []);
  const enough = tries.find(({ size }) => size >= min);
  tries.sort((a, b) => b.size - a.size);
  return enough ?? tries.find(({ size, rows }) => size >= READABLE && rows.length <= max) ?? tries[0];
}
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
  const words = lineCuts(copy).map(({ index }) => index);
  // Phrase edges that force much smaller type, or leave a stub between two long lines, give way to even lines.
  const balanced = (rows: string[], s: number) => {
    const w = rows.map(measure), stub = rows.length > 2 && Math.min(...w) < Math.max(...w) * 0.5;
    const even = stub || s < size * 0.8 ? packed(c, font, copy, width, Math.max(s, Math.floor(size * 0.8)), heavy, max) : undefined;
    return even && even.rows.length <= max && even.size >= s * (stub ? 1 : 1.15) ? { ...even, weight: heavy } : { rows, size: s, weight: heavy };
  };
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
      if (best) return balanced(best, s);
      if (max > 2) for (const a of edges) for (const b of edges) if (b > a) {
        const rows = [copy.slice(0, a).trim(), copy.slice(a, b).trim(), copy.slice(b).trim()];
        const w = rows.map(measure);
        if (rows.every(Boolean) && Math.max(...w) <= width && Math.max(...w) - Math.min(...w) < spread) { best = rows; spread = Math.max(...w) - Math.min(...w); }
      }
      if (best) return balanced(best, s);
    }
  }
  const tight = packed(c, font, copy, width, Math.min(size, min), heavy, max);
  return tight && tight.size > single ? { ...tight, weight: heavy } : { rows: [copy], size: Math.max(12, single), weight: heavy };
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
type NoteStyle = { min: number; weight: number; max?: number; ink?: string };
/** The lines of what comes after the amount: one for every text of it when each fits on its own. */
function noteLines(s: Stage, scene: ValueScene, width: number, size: number, style: NoteStyle) {
  const { note, notes } = scene, max = style.max ?? 2;
  const own = notes && notes.length <= max && s.timed(scene.order.count) ? notes.map(text => layout(s.c, s.font, text, width, size, style.min, style.weight, 1)) : [];
  return own.length && own.every(line => line.size >= style.min)
    ? { rows: own.map(line => line.rows[0]), size: Math.min(...own.map(line => line.size)), weight: Math.max(...own.map(line => line.weight)) }
    : layout(s.c, s.font, note, width, size, style.min, style.weight, max);
}
/** Writes what comes after the amount. Every text of it has its place from the start and comes in when it is said. */
function writeNote(s: Stage, scene: ValueScene, x: number, y: number, width: number, size: number, style: NoteStyle) {
  const { value: place, count } = scene.order, { notes } = scene;
  if (!notes || !s.timed(count)) return enter(s, s.at(place + 1, count), () => write(s, scene.note, x, y, width, size, style));
  const { c } = s, l = noteLines(s, scene, width, size, style), step = l.size * 1.32;
  let part = 0, left = notes[0].replace(/\s/gu, "").length;
  l.rows.forEach((row, i) => {
    c.font = `${l.weight} ${l.size}px ${s.font}`;
    const from = x - c.measureText(row).width / 2;
    for (let start = 0; start < row.length;) {
      let end = start;
      while (end < row.length && (left || /\s/u.test(row[end]))) if (!/\s/u.test(row[end++])) left--;
      const text = row.slice(start, end), textX = from + c.measureText(row.slice(0, start)).width;
      enter(s, s.at(place + 1 + part, count), () => {
        c.textAlign = "left";
        c.textBaseline = "middle";
        c.fillStyle = style.ink ?? s.ink;
        c.fillText(text, textX, y + (i - (l.rows.length - 1) / 2) * step);
      });
      if (!left && part < notes.length - 1) left = notes[++part].replace(/\s/gu, "").length;
      if (end === start) break;
      start = end;
    }
  });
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

/** Fits a picture that needs the page from `topmost` down under the headline, and lets it grow when that has gone. */
function underTitle(s: Stage, topmost: number) {
  if (s.free >= 1) return;
  const k = 1 - (1 - (BOTTOM - UNDER_TITLE) / (BOTTOM - topmost)) * (1 - s.free);
  s.c.translate(270, BOTTOM);
  s.c.scale(k, k);
  s.c.translate(-270, -BOTTOM);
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

/** The open book lies with its spine foot on (x, y); `flip` 0..1 turns one page, `rise` high at the middle. */
function openBook(s: Stage, x: number, y: number, k: number, flip: number, rise = 46) {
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
    const angle = Math.PI * flip, reach = 116 * Math.cos(angle), lift = rise * Math.sin(angle);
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
      coin(c, px, py - 110 * (1 - drop), rx, h, GOLD, 0.55 * clamp(1 - Math.abs(local - 0.8) * 5));
      c.restore();
    }
  });
}

/** Next to a larger amount of the same clip the stack is lower: 120,000 baht is no pile as high as 305,000. */
function pileOf(amount: number, around: readonly string[]) {
  const most = Math.max(amount, ...around.flatMap(text => motionQuantities(text)).flatMap(found => {
    const parts = numberParts(found[0]);
    return parts && /บาท$/u.test(parts.unit) ? [parts.amount] : [];
  }));
  return most > 0 && amount > 0 ? Math.max(6, Math.round(15 * amount / most)) : 15;
}

/** A coin seen from the front, a little from above. */
function disc(c: Ctx, x: number, y: number, r: number, tilt: number, spin: number, shine = 0) {
  const [edge, body, bright, face, rim] = GOLD, ry = r * tilt, depth = r * 0.17;
  c.save();
  c.translate(x, y);
  c.rotate(spin);
  for (let i = 4; i >= 0; i--) oval(c, 0, depth * i / 4, r, ry, i === 4 ? edge : fade(c, -r, 0, r, 0, edge, body, bright, body, edge));
  oval(c, 0, 0, r, ry, rim);
  oval(c, 0, -r * 0.015, r * 0.95, ry * 0.95, fade(c, -r, -ry, r, ry, bright, face, body));
  c.scale(1, tilt);
  c.strokeStyle = rim;
  c.lineWidth = r * 0.05;
  c.beginPath();
  c.arc(0, 0, r * 0.76, 0, TAU);
  c.stroke();
  c.lineWidth = r * 0.1;
  c.lineCap = "round";
  c.lineJoin = "round";
  const u = r * 0.19;
  c.beginPath();
  c.moveTo(-u, -u * 2);
  c.lineTo(-u, u * 2);
  c.moveTo(-u, -u * 2);
  c.bezierCurveTo(u * 2, -u * 2.3, u * 2, 0, -u, 0);
  c.bezierCurveTo(u * 2.6, 0, u * 2.6, u * 2.3, -u, u * 2);
  c.moveTo(0, -u * 2.8);
  c.lineTo(0, u * 2.8);
  c.stroke();
  c.globalAlpha *= 0.5;
  c.beginPath();
  c.arc(0, 0, r * 0.86, Math.PI * 1.05, Math.PI * 1.45);
  c.strokeStyle = "#FFFFFF";
  c.lineWidth = r * 0.07;
  c.stroke();
  c.restore();
  if (shine > 0) { c.save(); c.globalAlpha *= shine; c.translate(x, y); c.rotate(spin); oval(c, 0, 0, r, ry, "#FFFFFF"); c.restore(); }
}

/** A glass jar standing on `y` that holds exactly `total` coins once `landed` reaches it. */
function jar(s: Stage, x: number, y: number, h: number, total: number, landed: number, color: string, ceiling = 0) {
  const { c, dark } = s, w = Math.min(430, Math.max(h, Math.min(390, h * 1.6))), left = x - w / 2, top = y - h, lip = h * 0.1, neck = w * 0.39;
  const body = () => {
    c.beginPath();
    c.moveTo(x - neck, top + lip);
    c.bezierCurveTo(x - neck, top + lip + h * 0.09, left, top + lip + h * 0.07, left, top + lip + h * 0.2);
    c.lineTo(left, y - w * 0.15);
    c.quadraticCurveTo(left, y, left + w * 0.15, y);
    c.lineTo(left + w * 0.85, y);
    c.quadraticCurveTo(left + w, y, left + w, y - w * 0.15);
    c.lineTo(left + w, top + lip + h * 0.2);
    c.bezierCurveTo(left + w, top + lip + h * 0.07, x + neck, top + lip + h * 0.09, x + neck, top + lip);
    c.closePath();
  };
  oval(c, x, y + 4, w * 0.62, h * 0.045, dark ? "#00000066" : "#0000001F");
  glow(c, x, y - h * 0.32, w * 0.9, h * 0.62, ember(color), (dark ? 0.24 : 0.16) + 0.2 * landed / total);
  body();
  c.fillStyle = fade(c, left, 0, left + w, 0, dark ? "#FFFFFF2B" : "#8FB6C833", dark ? "#FFFFFF0D" : "#FFFFFF66", dark ? "#FFFFFF20" : "#8FB6C82B");
  c.fill();
  // The jar is open: the far side of the rim, then the coins, then the near side.
  const rimX = neck + w * 0.035, rimY = Math.min(lip * 0.5, w * 0.06), rim = top + rimY, band = lip * 0.72;
  const glass = dark ? "#FFFFFFC4" : "#6E93A6", rimLine = Math.max(2.4, h * 0.009);
  oval(c, x, rim, rimX, rimY, dark ? "#0000005C" : "#8FB6C840");
  c.beginPath();
  c.ellipse(x, rim, rimX, rimY, 0, Math.PI, TAU);
  c.strokeStyle = glass;
  c.lineWidth = rimLine;
  c.stroke();
  // Rows of coins that lean on each other, wide and narrow in turn, up to about two thirds of the jar.
  const rows: number[] = [], wide = total <= 4 ? 3 : total <= 13 ? 4 : 5;
  for (let left = total; left > 0; left -= rows[rows.length - 1]) rows.push(Math.min(left, rows.length % 2 ? wide - 1 : wide));
  const r = Math.min(w * 0.88 / (2 * wide), h * 0.66 / (0.9 + rows.length * 1.1)), step = Math.min(r * 1.5, (h * 0.68 - r * 1.8) / Math.max(1, rows.length - 1));
  const floor = y - h * 0.035 - r * 0.92;
  let index = 0;
  c.save();
  c.beginPath();
  c.rect(0, ceiling, 540, 960 - ceiling);
  c.clip();
  rows.forEach((count, row) => {
    for (let i = 0; i < count; i++, index++) {
      const local = clamp(landed - index);
      if (local <= 0) continue;
      const roll = Math.sin(index * 12.9898) * 0.5, full = row % 2 ? wide - 1 : wide;
      const px = x + (i - (full - 1) / 2) * (w * 0.88 / wide) + roll * r * 0.16, py = floor - row * step + roll * r * 0.2;
      // It drops through the neck, turns over on the way and settles on the heap.
      const fall = clamp(local / 0.72) ** 1.8, rest = clamp((local - 0.72) / 0.28);
      const from = top - r * 0.7, spin = roll * 0.7, tilt = 0.8 + 0.12 * Math.cos(index * 7.3);
      c.save();
      c.globalAlpha *= clamp(local * 7);
      disc(c, x + roll * neck * 0.7 + (px - x - roll * neck * 0.7) * fall ** 1.6, from + (py - from) * fall - r * 0.16 * Math.sin(Math.PI * rest),
        r, tilt * (1 - 0.7 * Math.abs(Math.sin(Math.PI * 2 * fall)) * (1 - fall)), spin * fall + (1 - fall) * roll * 3, 0.5 * Math.sin(Math.PI * rest));
      c.restore();
    }
  });
  c.restore();
  // The front of the glass lies over the coins.
  c.save();
  body();
  c.clip();
  c.fillStyle = fade(c, 0, y - h * 0.09, 0, y, "#FFFFFF00", dark ? "#FFFFFF2E" : "#FFFFFF66");
  c.fillRect(left, y - h * 0.09, w, h * 0.09);
  box(c, left + w * 0.07, top + h * 0.3, w * 0.065, h * 0.5, w * 0.033, fade(c, 0, top + h * 0.3, 0, top + h * 0.8, "#FFFFFFB8", "#FFFFFF14"));
  box(c, left + w * 0.165, top + h * 0.3, w * 0.02, h * 0.3, w * 0.01, "#FFFFFF66");
  box(c, left + w * 0.9, top + h * 0.36, w * 0.028, h * 0.42, w * 0.014, "#FFFFFF52");
  c.restore();
  body();
  c.strokeStyle = fade(c, left, top, left + w, y, dark ? "#FFFFFFD9" : "#6E93A6", dark ? "#FFFFFF66" : "#9DBAC7", dark ? "#FFFFFFB0" : "#6E93A6");
  c.lineWidth = Math.max(3, h * 0.012);
  c.stroke();
  c.beginPath();
  c.ellipse(x, rim, rimX, rimY, 0, Math.PI, 0, true);
  c.lineTo(x + rimX, rim + band);
  c.ellipse(x, rim + band, rimX, rimY, 0, 0, Math.PI);
  c.closePath();
  c.fillStyle = fade(c, x - neck, 0, x + neck, 0, dark ? "#FFFFFF80" : "#B7D2DE", dark ? "#FFFFFF2E" : "#EAF5FA", dark ? "#FFFFFF6B" : "#B7D2DE");
  c.fill();
  c.strokeStyle = glass;
  c.lineWidth = rimLine;
  c.stroke();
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

const LEFT_OVER = /เหลือ|ขาด|ยังไม่|รออีก/u;
function tiles(s: Stage, x: number, y: number, w: number, h: number, total: number, q: number, unit: string, open = false) {
  const { c, primary, accent, ink } = s, person = /(?:คน|ราย|ท่าน)$/u.test(unit), leaf = /(?:สัปดาห์|เดือน|ปี)$/u.test(unit), star = /ดาว$/u.test(unit);
  let cols = 1;
  while (Math.ceil(total / cols) * (w / cols) > h && cols < 14) cols++;
  cols = Math.min(cols, total);
  const rows = Math.ceil(total / cols), cell = Math.min(w / cols, h / rows, 92);
  for (let i = 0; i < total; i++) {
    const row = Math.floor(i / cols), inRow = row === rows - 1 ? total - row * cols : cols;
    const cx = x + (i % cols - (inRow - 1) / 2) * cell, cy = y + h / 2 + (row - (rows - 1) / 2) * cell, on = pop(q * (total + 1) - i), size = cell * 0.76;
    if (person) {
      c.save(); c.globalAlpha *= 0.16; oval(c, cx, cy - size * 0.24, size * 0.2, size * 0.2, ink); box(c, cx - size * 0.32, cy + size * 0.02, size * 0.64, size * 0.44, size * 0.22, ink); c.restore();
    }
    if (q * (total + 1) <= i) continue;
    c.save();
    c.translate(cx, cy);
    c.scale(on, on);
    const fill = fade(c, 0, -size / 2, 0, size / 2, mix(i % 5 === 4 ? accent : primary, "#FFFFFF", 0.3), i % 5 === 4 ? accent : primary);
    if (person) { oval(c, 0, -size * 0.24, size * 0.2, size * 0.2, fill); box(c, -size * 0.32, size * 0.02, size * 0.64, size * 0.44, size * 0.22, fill); }
    else if (leaf) {
      // A leaf of a calendar: a head with two rings and the days as dots, never a number of its own.
      box(c, -size / 2, -size / 2, size, size, size * 0.16, "#F8FAFC");
      box(c, -size / 2, -size / 2, size, size * 0.27, [size * 0.16, size * 0.16, 0, 0] as unknown as number, fill);
      for (const side of [-1, 1]) box(c, side * size * 0.24 - size * 0.035, -size * 0.58, size * 0.07, size * 0.2, size * 0.035, ink);
      for (let k = 0; k < 12; k++) oval(c, (k % 4 - 1.5) * size * 0.2, -size * 0.08 + Math.floor(k / 4) * size * 0.19, size * 0.05, size * 0.05, mix("#F8FAFC", primary, 0.55));
    } else if (star) sparkle(c, 0, 0, size * 0.56, i % 5 === 4 ? primary : accent);
    else {
      // "เหลืออีก 54 ตัว": what is still to be done has no tick.
      box(c, -size / 2, -size / 2, size, size, size * 0.24, fill);
      if (!open) tick(c, 0, 0, size * 0.5, inkFor(i % 5 === 4 ? accent : primary), Math.max(2, size * 0.09), 1);
    }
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

/** When the amount stands bright: the moment it is said. From then on no caption has to say it. */
const numberLands = (s: Stage, spoken: number) => Math.min(s.settle - LANDED, Math.max(0.3, s.result, spoken));
function numberProgress(s: Stage, spoken: number, from = 0.2) {
  const end = numberLands(s, spoken), start = Math.min(from, end - 0.4);
  const x = end > start ? clamp((s.t - start) / (end - start)) : 1;
  return 1 - (1 - x) ** 1.5;
}

/** How bright an amount stands before it is said. */
const SOFT = 0.5;
/**
 * An amount never counts up: every step on the way would be a wrong fact in a stopped frame. The real one
 * grows into place as it is said. Until then it stands there softly when its words lead to it, or not at all.
 * A dial turns its amount in, each wheel with the true digit on every face (rollIn).
 */
const amountComes = (s: Stage, spoken: number, leads = false) => {
  const start = Math.min(s.settle - LANDED, Math.max(s.result, spoken)), x = (s.t - start) / 0.4;
  return leads ? { start, shown: Math.max(SOFT * out(s.t / 0.4), smooth(x * 1.6)), size: 0.88 + 0.12 * out(x) } : { start, shown: out(x * 1.6), size: 0.78 + 0.22 * out(x) };
};
/**
 * A gauge is never filled without its amount. Its words lead to the amount, so that is there from the
 * first frame and lights up when it is said. When the words ask for it, both wait for the answer.
 */
function gauge(s: Stage, scene: ValueScene, spoken: number) {
  const lands = numberLands(s, spoken), from = scene.asks ? Math.max(lands - 0.1, s.held) : -0.35, end = scene.asks ? from + Math.min(0.6, Math.max(0.1, s.settle - from)) : Math.min(1.1, Math.max(0.4, s.settle));
  const x = clamp((s.t - from) / (end - from)), lit = smooth((s.now - lands) / 0.22);
  return { lands, fill: 1 - (1 - x) ** 1.8, shown: scene.asks ? out((s.t - from) / 0.25) : SOFT + (1 - SOFT) * lit };
}

/** Finished books and the open one on top. A book counts once it lies in the pile, the last one as the amount is said; `next` is the way of the one coming in. */
function bookPile(s: Stage, spoken: number, whole: number) {
  const lands = numberLands(s, spoken), start = Math.min(0.15, lands - 0.3), read = s.t >= lands, tail = Math.max(0.12, Math.min(0.35, s.settle - lands));
  const done = read ? whole - 1 - Math.min(0.4, whole - 1) * (1 - out((s.t - lands) / tail))
    : Math.max(0, whole - 1.4) * (1 - (1 - clamp((s.t - start) / (lands - start))) ** 1.25);
  const under = read ? whole - 1 : Math.max(0, Math.min(whole - 2, Math.floor(done + 0.4)));
  // With all of them read, one more page turns before the picture rests.
  const last = lands + tail + 0.2, stop = Math.min(last + 1.1, s.total - HOLD);
  return { count: 1 + under, under: Math.floor(done + 1e-6), next: done % 1, page: done < whole - 1 ? done % 1 : stop - last > 0.6 ? clamp((s.t - last) / (stop - last)) : 0 };
}

function valueScene(s: Stage, scene: ValueScene) {
  const { c, top, low, primary, accent, ink } = s;
  const place = scene.order.value, said = s.at(place, scene.order.count);
  const { parts, share } = scene, spoken = s.said(place, scene.order.count);
  // The dial is already on its way in the first frame.
  const comes = amountComes(s, spoken, scene.leads), dial = share && gauge(s, scene, spoken);
  if (dial && scene.art !== "battery") return ringScene(s, scene, dial);
  const pile = scene.art === "books" && parts ? bookPile(s, spoken, parts.amount) : undefined;
  const q = pile ? pile.count / parts!.amount : numberProgress(s, spoken), early = dial ? !scene.asks : scene.leads && Boolean(parts);
  backdrop(s, low ? 470 : 400);
  const labelY = top + (low ? 34 : 78);
  let used = 0;
  const size = low ? 170 : scene.label ? 262 : 300, below = low ? 92 : 148;
  // Until the amount is said its words stand in the room for both.
  const alone = early || s.held ? 0 : 1 - smooth((s.t - (parts ? comes.start : Math.max(said, s.result)) + 0.3) / 0.35);
  enter(s, s.held, () => {
    c.translate(270, labelY + (below + size * 0.2) * 0.5 * alone);
    c.scale(1 + 0.12 * alone, 1 + 0.12 * alone);
    used = write(s, scene.label, 0, 0, 452, low ? 38 : 44, { min: 26, max: 3 });
  }, 14);
  const y = labelY + used / 2 + below;
  const sign = parts && SIGN.test(parts.head) ? parts.head : "", shown = parts ? sign + parts.digits : scene.value;
  const light = s.dark ? fade(c, 0, y - size * 0.4, 0, y + size * 0.4, "#FFFFFF", mix("#FFFFFF", primary, 0.28)) : ink;
  let numberBottom = y + size * 0.4;
  c.save();
  // Under the headline there is only the picture.
  if (s.held) c.globalAlpha *= out((s.t - Math.min(said, s.held + HELD_STEP_MS / 1000)) / 0.35);
  if (parts) {
    c.globalAlpha *= dial ? dial.shown : comes.shown;
    if (!dial || scene.asks) { c.translate(270, y); c.scale(comes.size, comes.size); c.translate(-270, -y); }
  }
  if (parts && !s.glass) {
    // Digits and unit share a baseline; the unit is a little under half the digits.
    c.font = `800 100px ${s.font}`;
    const widest = Math.max(...[parts.digits, parts.digits.replace(/[0-9]/g, "0")].map(text => c.measureText(sign + text).width)) / 100;
    const digits = c.measureText(sign + parts.digits).width / 100;
    c.font = `700 100px ${s.font}`;
    const unit = parts.unit ? c.measureText(parts.unit).width / 100 : 0;
    const stacked = Boolean(parts.unit) && widest > 2.4, ratio = !parts.unit || stacked ? 0 : widest > 1.8 ? 0.5 : 0.44, gap = ratio && !/^%/.test(parts.unit) ? 0.09 : ratio ? 0.02 : 0;
    const f = Math.min(size, 456 / (widest + unit * ratio + gap));
    const width = f * (digits + unit * ratio + gap), left = 270 - width / 2, base = y + f * 0.36;
    if (parts.head && !sign) write(s, parts.head, 270, y - f * 0.36 - 24, 400, 42, { ink: mix(ink, primary, 0.42) });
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
    const l = layout(c, s.font, scene.value, 452, Math.min(size, parts ? 168 : 128), 44, 800, 2);
    const block = l.rows.length * l.size * 1.2, middle = l.rows.length > 1 ? labelY + used / 2 + block / 2 + (low ? 10 : 28) : y - (low ? 0 : 24);
    c.save();
    c.shadowColor = s.dark ? `${primary}88` : "#00000022";
    c.shadowBlur = 30;
    if (parts || s.t >= Math.max(said, s.result)) write(s, scene.value, 270, middle, 452, l.size, { min: Math.min(44, l.size), weight: 800, ink: light, lead: 1.2 });
    c.restore();
    numberBottom = middle + block / 2 - l.size * 0.18;
  }
  c.restore();
  let artTop = numberBottom + (low ? 26 : 40);
  if (scene.note) {
    const noteStyle = [low ? 30 : 36, low ? 24 : 26] as const, l = noteLines(s, scene, 448, noteStyle[0], { min: noteStyle[1], weight: 600, max: 3 });
    const tall = l.rows.length * l.size * 1.32;
    writeNote(s, scene, 270, artTop + tall / 2 - 8, 448, noteStyle[0], { min: noteStyle[1], weight: 600, max: 3, ink: mix(ink, primary, 0.2) });
    artTop += tall + 16;
  } else {
    const w = 118 * out(!parts ? q * 1.6 : (s.t - (dial && early ? 0 : comes.start)) / 0.4) * s.free;
    if (w > 1) box(c, 270 - w / 2, artTop - 8, w, 7, 3.5, accent);
    artTop += 22;
  }
  artTop += (UNDER_TITLE + 14 - artTop) * (1 - s.free);
  const h = BOTTOM - artTop, mid = artTop + h / 2, whole = parts ? Math.round(parts.amount) : 0;
  if (h < 96) return;
  if (pile) {
    // The book being read stays on top; it makes room, and the finished one slides in under it.
    const { under, next, page } = pile, room = h - 132, thick = Math.min(34, room / Math.max(1, whole - 1));
    const covers = [primary, "#E9F6FB", accent, mix(primary, s.bg, 0.45), mix(accent, "#FFFFFF", 0.45), mix(primary, "#FFFFFF", 0.4)];
    const lifted = (under + out(next / 0.25)) * thick;
    oval(c, 270, BOTTOM + 3, 186, 13, "#00000066");
    for (let i = 0; i < under + (next > 0.08 ? 1 : 0); i++) {
      // It starts beside the pile, near enough to be whole inside the frame.
      const slide = i === under ? 1 - out((next - 0.08) / 0.42) : 0, w = 268 + (i * 37) % 46;
      closedBook(s, 270 - w / 2 + ((i * 29) % 26 - 13) + (i % 2 ? 1 : -1) * 82 * slide, BOTTOM - (i + 1) * thick, w, thick - 2, covers[i % covers.length], i);
    }
    // The turning page stops short of the number above the pile.
    const foot = BOTTOM - lifted - 6;
    openBook(s, 270, foot, 1.02, page, clamp((foot - artTop - 110) / 46) * 46);
  } else if (scene.art === "pages") {
    const k = Math.min(1.75, h / 140), turns = parts ? Math.min(6, Math.max(2, whole / 7)) : 4;
    oval(c, 270, BOTTOM + 4, 150 * k, 12, "#00000066");
    openBook(s, 270, BOTTOM - 8 * k, k, q < 1 ? (q * turns) % 1 : 0, Math.min(46, h / k - 112));
  } else if (scene.art === "coins") {
    const total = s.pile ?? 15;
    coins(s, 270, BOTTOM - 16, 430, h - 10, total, q * total);
  } else if (scene.art === "clock") clock(s, 270, mid, Math.min(120, h / 2 - 14), scene, q);
  else if (scene.art === "days") calendar(s, 270, artTop + 14, Math.min(420, h * 1.8), h - 14, whole, q);
  // What is counted comes with its amount: before that it would be a row of empty boxes.
  else if (scene.art === "tiles") tiles(s, 270, artTop, 440, h, whole, clamp((s.t - comes.start) / Math.max(0.12, Math.min(0.6, s.settle - comes.start))), scene.parts?.unit ?? "", !isFirstLookText() && LEFT_OVER.test(scene.label));
  else if (scene.art === "trend") trendBars(s, 270, artTop + 6, 400, h - 6, scene.trend === "up", q);
  else if (scene.art === "battery") {
    const bh = Math.min(150, h - 20), bw = 330, x = 262 - bw / 2, y0 = mid - bh / 2;
    box(c, x, y0, bw, bh, 26, `${ink}10`, ink, 7);
    box(c, x + bw + 8, mid - 28, 15, 56, 6, ink);
    // A battery that is being used up starts full and loses the share; the lost part stays marked.
    const room = bw - 32, part = share!.part, w = room * (scene.drains ? 1 - part * dial!.fill : part * dial!.fill);
    if (scene.drains) {
      const left = x + 16 + w;
      c.save();
      c.beginPath();
      c.roundRect(x + 16, y0 + 16, room, bh - 32, 14);
      c.clip();
      box(c, left, y0 + 16, room - w, bh - 32, 0, "#FF4D5E2E");
      for (let i = 0; i < 24; i++) { const at = x + 16 + room - i * 22; if (at > left - bh) trace(c, "#FF4D5E88", 5, Math.max(left, at), y0 + 16 + Math.max(0, left - at), at + bh - 32, y0 + bh - 16); }
      c.restore();
    }
    if (w > 2) box(c, x + 16, y0 + 16, w, bh - 32, Math.min(14, w / 2), fade(c, x, 0, x + bw, 0, primary, accent));
    // Under the headline the amount stands in the battery until there is room above it.
    if (dial && early && s.free < 1) {
      c.save();
      c.globalAlpha *= dial.shown * (1 - s.free);
      write(s, scene.value, 262, mid + 2, bw - 60, 84, { min: 40, weight: 800, max: 1, ink });
      c.restore();
    }
  } else waves(s, artTop, Math.min(h, 220), Math.max(q, 0.35));
}

/** The amount of a dial turns into place like the wheels of a counter. Every face carries the true digit, so a stopped frame never names another amount. */
function rollIn(s: Stage, value: string, size: number, ink: string, q: number) {
  const { c } = s, letters = Array.from(value), step = size * 0.86;
  c.font = `800 ${size}px ${s.font}`;
  const whole = c.measureText(value).width;
  let from = -whole / 2, turn = 2;
  letters.forEach((letter, i) => {
    const to = c.measureText(letters.slice(0, i + 1).join("")).width - whole / 2, at = /[0-9]/u.test(letter) ? (1 - q) * turn++ : 0;
    const near = Math.floor(at);
    for (const face of at ? [near, near + 1] : [0]) {
      const away = face - at;
      c.save();
      c.beginPath();
      c.rect(i ? from : from - size, -size * 1.6, to - from + (i ? 0 : size) + (i === letters.length - 1 ? size : 0), size * 3.2);
      c.clip();
      c.globalAlpha *= 1 - Math.abs(away);
      c.translate(0, away * step);
      write(s, value, 0, 0, whole * 2, size, { min: size, weight: 800, max: 1, ink });
      c.restore();
    }
    from = to;
  });
}

function ringScene(s: Stage, scene: ValueScene, dial: ReturnType<typeof gauge>) {
  const { c, top, low, primary, accent, ink, dark } = s, share = scene.share!;
  // A closing phrase gets its own line in the panel, so the dial gives up some room.
  const extra = scene.note ? (low ? 52 : 78) : 0, r = (low ? 118 : 156) - extra * 0.32, labelY = top + (low ? 26 : 74) - extra * 0.3;
  const cy = labelY + (low ? 60 : 86) + r;
  backdrop(s, cy);
  c.save();
  // A name of two lines needs more room between the edge of the panel and the dial.
  const two = layout(c, s.font, scene.label, 424, low ? 34 : 42, 25, 700, 2).rows.length > 1, more = two ? low ? 14 : 22 : 0;
  underTitle(s, s.glass ? labelY - 58 - more : cy - r - 40);
  const size = Math.min(low ? 50 : 66, 392 / share.cells - 12), rowY = cy + r + (low ? 62 : 98) - extra * 0.18, noteY = rowY + size / 2 + extra * 0.62;
  if (s.glass) panel(s, 34, labelY - (low ? 40 : 58) - more, 472, rowY + size / 2 + extra + (low ? 22 : 34) - labelY + (low ? 40 : 58) + more, 40);
  enter(s, s.held, () => { write(s, scene.label, 270, labelY + (low ? 0 : 6) - more * 0.6, 424, (low ? 34 : 42) - (two ? 6 : 0), { min: 25 }); }, 14);
  const fill = share.part * dial.fill, start = -Math.PI / 2;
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
  // A light runs around the dial for as long as the amount is awaited.
  const waits = 1 - smooth((s.t - dial.lands + 0.3) / 0.3);
  if (waits > 0) {
    const a = start + s.t * 2.4;
    c.save();
    c.globalAlpha *= 0.55 * waits;
    c.beginPath();
    c.arc(270, cy, r + 19, a, a + 0.5);
    c.strokeStyle = accent;
    c.lineWidth = 5;
    c.stroke();
    c.restore();
  }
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
  // The amount lights up as it lands and stays lit; a ring of light runs out from it.
  const since = (s.now - (scene.asks ? Math.max(dial.lands, s.held) : dial.lands)) / 0.45, lit = smooth(since * 2);
  const landed = 1 + 0.08 * Math.sin(Math.PI * clamp(since)) * (1 - 0.4 * clamp(since));
  if (since > 0 && since < 1) {
    c.save();
    c.globalAlpha *= 0.8 * (1 - since);
    c.beginPath();
    c.arc(270, cy, r + 14 + 62 * out(since), 0, TAU);
    c.strokeStyle = accent;
    c.lineWidth = 7 * (1 - since) + 1;
    c.stroke();
    c.restore();
  }
  if (lit > 0) glow(c, 270, cy, r * 0.94, r * 0.94, accent, (dark ? 0.24 : 0.2) * lit);
  // On a dark dial the amount stays light, and the accent is its glow.
  const digits = dark ? mix(ink, accent, 0.1 * lit) : lit ? mix(ink, legible(accent, mix(s.bg, primary, 0.2), ink), lit) : ink;
  c.save();
  if (lit && dark) { c.shadowColor = accent; c.shadowBlur = 20 * lit; }
  c.translate(270, cy + 4);
  c.scale(landed, landed);
  if (parts) {
    c.globalAlpha *= dial.shown;
    c.font = `800 100px ${s.font}`;
    const f = Math.min(low ? 84 : 116, (r * 2 - 62) * 100 / c.measureText(scene.value).width);
    // The digits stand a moment before the ring does.
    const turned = 1 - (1 - clamp(dial.fill / 0.9)) ** 1.5;
    if (turned < 1 && !isFirstLookText()) rollIn(s, scene.value, f, digits, turned);
    else write(s, scene.value, 0, 0, r * 2 - 40, f, { min: Math.min(30, f), weight: 800, max: 1, ink: digits });
  } else {
    // "3 จาก 5 ข้อ": the first number leads, the whole sits under it.
    const cut = scene.value.search(/จาก|ใน/u), first = scene.value.slice(0, cut).trim(), rest = scene.value.slice(cut).trim();
    c.globalAlpha *= dial.shown;
    write(s, first, 0, -r * 0.16, r * 1.5, low ? 92 : 128, { min: 40, weight: 800, max: 1, ink: digits });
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
  if (scene.note) writeNote(s, scene, 270, noteY, 424, low ? 28 : 32, { min: 24, weight: 600 });
  c.restore();
}

function priceTag(s: Stage, x: number, y: number, k: number, angle: number, arrow: number, lower: boolean, saved = "", turned = 0) {
  const { c, accent, bg } = s, back = turned > 0.5, hole = inkFor(accent) === "#000000" ? mix(bg, "#000000", 0.4) : "#FFFFFF";
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.scale(k, k);
  trace(c, `${s.ink}AA`, 2.4, 0, -70, 0, 46);
  c.scale(Math.max(0.03, Math.abs(Math.cos(Math.PI * turned))), 1);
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
  if (back) {
    // The other side of the tag says what the new price takes off.
    write(s, `-${saved}`, 0, 112, 124, 60, { min: 20, weight: 800, max: 1, ink: hole });
    write(s, "บาท", 0, 161, 124, 32, { weight: 700, max: 1, ink: hole });
  } else for (let i = 0, bx = -50; bx < 48; i++) {
    const w = [3, 2, 5, 2, 4, 2, 3, 6][i % 8];
    c.fillStyle = hole;
    c.fillRect(bx, 152, w, 28);
    bx += w + [3, 4, 2, 3][i % 4];
  }
  if (arrow > 0 && !back) {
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
  // A cut price is on its way before the new amount is said: the old one is crossed out and an empty place opens below it.
  const wait = to - from, early = scene.lower && wait > 1.6 ? from + Math.max(1, wait * 0.42) : Math.max(from, to);
  const now = (s.t - to) / 0.45, both = (s.t - early) / 0.45, settled = smooth(both);
  // Below a title the tag hangs from that title: its hole and its string are always whole.
  const wide = scene.title ? layout(c, s.font, scene.title, 452, 38, 26, 700, 2) : undefined, twoRows = low && wide && wide.rows.length > 1;
  const titleSize = twoRows ? 30 : 38, titleY = top + (twoRows ? -4 : low ? 6 : 40);
  const titleEnd = wide ? titleY + wide.rows.length * Math.min(titleSize, wide.size) * 0.66 : 0;
  const hung = low && titleEnd > 0;
  const zoom = 1 - settled, k = (hung ? twoRows ? 0.42 : 0.46 : low ? 0.66 : scene.title ? 0.84 : 1.08) * (1 + (low ? 0.1 : 0.28) * zoom);
  // The old price waits in the middle and makes room when the new one is said.
  const shift = (low ? 56 : 78) * zoom;
  const tagTop = (hung ? titleEnd + 12 : top + (low ? -14 : scene.title ? 78 : 14)) + shift, cardY = tagTop + 214 * k + 22;
  backdrop(s, cardY + 130);
  if (scene.title) enter(s, 0, () => { write(s, scene.title, 270, titleY, 452, titleSize, { min: 26 }); }, 12);
  const sway = 0.24 * Math.exp(-s.t * 0.75) * Math.cos(s.t * 3.4) + (now > 0 ? 0.1 * Math.exp(-(s.t - to) * 2.6) * Math.sin((s.t - to) * 7) : 0);
  // Once both prices are read the card has one more beat: the tag turns over, or light runs over the new price.
  const read = Math.max(from, to), next = Math.min(read + 1.05, s.total - HOLD - 0.65), more = next > read + 0.7 ? clamp((s.t - next) / 0.6) : 0;
  c.save();
  if (titleEnd) { c.beginPath(); c.rect(0, titleEnd, 540, 960); c.clip(); }
  if (scene.baht) priceTag(s, 270, tagTop, k, sway, smooth((s.t - early - 0.1) / 0.5), scene.lower, scene.saved, scene.saved ? smooth(more) : 0);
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
  c.restore();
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
  // Said before the old price, the new one first stands in its place.
  const y = cardY + (oldH + 20) * (to < from ? settled : 1), grown = pop(now / 1.1);
  if (early < to && both > 0 && now < 1) {
    // The empty place breathes and arrows run down into it.
    const breath = 0.5 + 0.5 * Math.sin((s.t - early) * 5 - 1.2), nx = Math.min(1, both * 1.2);
    c.save();
    c.globalAlpha *= smooth(nx) * (1 - clamp(now * 3));
    glow(c, 270, y + newH / 2, 300, 170, accent, 0.16 + 0.2 * breath);
    c.setLineDash([16, 13]);
    c.lineDashOffset = -s.t * 26;
    box(c, 40, y + 4, 460, newH - 8, 32, `${accent}14`, `${accent}CC`, 3.5);
    c.setLineDash([]);
    c.lineCap = "round";
    c.lineJoin = "round";
    for (let i = 0; i < 3; i++) {
      const step = ((s.t - early) * 0.9 + i / 3) % 1, ay = y + newH * (0.2 + 0.52 * step);
      c.save();
      c.globalAlpha *= Math.sin(Math.PI * step);
      trace(c, accent, 11, 270 - 38, ay - 10, 270, ay + 22, 270 + 38, ay - 10);
      c.restore();
    }
    c.restore();
  }
  if (now <= 0) return;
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
  if (!scene.saved && more > 0 && more < 1) {
    const x = -120 + 780 * smooth(more);
    c.save();
    c.beginPath();
    c.roundRect(36, y + 2, 468, newH - 4, 32);
    c.clip();
    c.globalAlpha *= 0.5 * Math.sin(Math.PI * more);
    shape(c, fade(c, x - 70, 0, x + 70, 0, `${accent}00`, accent, `${accent}00`), x - 40, y, x + 100, y, x + 40, y + newH, x - 100, y + newH);
    c.restore();
  }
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

/** The place a product is used, in plain page tones behind it. `floor` is where the product stands. */
function setting(s: Stage, place: VersusPlace, floor: number) {
  const { c } = s, tone = (part: number) => mix(s.bg, s.dark ? "#FFFFFF" : "#000000", part);
  if (place === "desk") {
    for (const x of [-104, 90]) box(c, x, floor + 12, 14, 70, 3, fade(c, 0, floor + 12, 0, floor + 82, tone(0.24), tone(0.14)));
    box(c, 34, floor + 12, 62, 30, 4, tone(0.2));
    box(c, 57, floor + 24, 16, 5, 2.5, tone(0.42));
    box(c, -124, floor, 248, 14, 5, fade(c, 0, floor, 0, floor + 14, tone(0.5), tone(0.32)));
    // A cup with pencils: this is where one works.
    [[74, -0.16, s.accent], [84, 0.04, tone(0.7)], [94, 0.2, s.primary]].forEach(([x, turn, ink]) => {
      c.save();
      c.translate(x as number, floor - 26);
      c.rotate(turn as number);
      box(c, -3.5, -44, 7, 46, 1.5, ink as string);
      shape(c, tone(0.85), -3.5, -44, 3.5, -44, 0, -54);
      c.restore();
    });
    box(c, 66, floor - 40, 37, 40, 5, fade(c, 66, 0, 103, 0, tone(0.46), tone(0.3)));
    return;
  }
  // A shoulder bag with its flap open to the product in front of it.
  c.save();
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(-8, floor - 122);
  c.bezierCurveTo(-4, floor - 214, 88, floor - 214, 92, floor - 122);
  c.strokeStyle = tone(0.3);
  c.lineWidth = 9;
  c.stroke();
  c.restore();
  box(c, -30, floor - 136, 144, 136, 20, fade(c, 0, floor - 136, 0, floor, tone(0.27), tone(0.17)));
  box(c, -30, floor - 136, 144, 62, 20, fade(c, 0, floor - 136, 0, floor - 74, tone(0.36), tone(0.28)));
  box(c, 32, floor - 86, 20, 26, 5, tone(0.55));
  c.save();
  c.setLineDash([7, 6]);
  trace(c, tone(0.4), 2, -14, floor - 14, 98, floor - 14);
  c.restore();
}

function versusScene(s: Stage, scene: VersusScene) {
  const { c, top, low, primary, accent, ink, dark } = s;
  const shift = scene.title ? 1 : 0, from = s.at(shift, 2 + shift), to = s.at(1 + shift, 2 + shift), first = Math.min(from, to);
  const subjects = versusSubjects(scene), art = subjects.length > 0;
  const twoRows = low && scene.title && layout(c, s.font, scene.title, 460, 44, 26, 700, 2).rows.length > 1;
  const head = twoRows ? 54 : low ? 22 : scene.title ? 128 : 66, room = BOTTOM - top - head - 4;
  const open = art ? room : Math.min(room, 452), openY = top + head + (room - open) * 0.42;
  // Under the headline the two pictures share the room below it, and grow when it has gone.
  const y = openY + (Math.max(openY, UNDER_TITLE) - openY) * (1 - s.free), h = open + (BOTTOM - 4 - UNDER_TITLE - open) * (1 - s.free);
  backdrop(s, y + h * 0.4);
  if (scene.title) enter(s, s.held, () => {
    // Alone on the card it stands in the middle.
    const alone = art || first < 0.6 ? 0 : 1 - smooth((s.t - first + 0.3) / 0.35), at = top + (low ? -8 : 58) + (room - open) * 0.3;
    c.translate(270, at + (openY + open * 0.4 - at) * alone);
    c.scale(1 + 0.12 * alone, 1 + 0.12 * alone);
    write(s, scene.title, 0, 0, 460, 44, { min: 26 });
  }, 12);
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
  const later = to < from ? 0 : 1, turn = Math.max(from, to), back = Math.min(turn + 1.1, s.total - HOLD - 0.5), dims = back - turn > 0.3 ? 0.3 : 0;
  // Without pictures a side has nothing to show before its words: the first one has the whole width until the other comes.
  const split = art ? 1 : smooth((s.t - turn + 0.1) / 0.4);
  sides.forEach((sideCopy, i) => {
    const color = i ? primary : second, start = i ? to : from;
    const away = 247 * (1 - split), wide = i === later ? 0 : away, x = 28 + i * 247 + (i !== later ? -i * away : i ? away : -away), w = 237 + wide, cx = x + w / 2, grown = 1 + 0.3 * wide / 247;
    // The side being spoken about leads; both are at full strength once both are said.
    const active = i === later ? smooth((s.t - turn) / 0.35) : 1 - dims * (smooth((s.t - turn) / 0.3) - smooth((s.t - back) / 0.5));
    const shown = s.held || i === later && !art ? 1 : i === later ? 0.3 + 0.7 * active : active;
    const { name, reason, text } = sideCopy;
    c.save();
    c.globalAlpha *= art ? out((s.t - (i === later ? 0.12 : 0)) / 0.4) : i === later ? out(split * 3) : first > 0.2 ? out((s.t - first + 0.1) / 0.4) : out(s.t / 0.4);
    c.save();
    c.shadowColor = dark ? "#00000066" : "#00000022";
    c.shadowBlur = 30;
    c.shadowOffsetY = 14;
    box(c, x, y, w, h, 28, dark ? mix(mix(s.bg, "#000000", 0.25), ember(color), 0.1) : mix(s.bg, color, 0.1));
    c.restore();
    box(c, x, y, w, h, 28, fade(c, 0, y, 0, y + h, `${ember(color)}1F`, `${ember(color)}0A`), color, 3);
    const named = s.held ? smooth((s.t - start + 0.1) / 0.5) : 1;
    const artH = h * (art ? 1 - 0.44 * named : 0.5), artY = y + artH * 0.54;
    // With a headline above, both things are at work from the start and once more when their side is said.
    const opens = s.held ? 0.15 + i * 0.7 : start, again = s.held && start - opens > 1.9 ? clamp((s.t - start) / 1.6) : 0;
    const life = clamp((s.t - opens) / 1.6), dip = Math.sin(Math.PI * smooth(again)), raised = smooth(life) * (1 - 0.8 * dip);
    c.save();
    c.beginPath();
    c.roundRect(x + 2, y + 2, w - 4, h - 4, 26);
    c.clip();
    glow(c, cx, artY, w * 0.62, artH * 0.6, ember(color), dark ? 0.4 : 0.2);
    if (art) {
      const subject = subjects[i], stand = subject === "stand";
      const place = stand ? versusPlace(text) : undefined, desk = place === "desk";
      const k = stand ? Math.min(desk ? 0.84 : 0.88, artH / (desk ? 412 : 318)) : Math.min(0.86, artH / 330);
      c.beginPath();
      c.rect(x, y, w, artH);
      c.clip();
      c.translate(cx, artY);
      c.scale(k, k);
      if (desk) c.translate(0, -30);
      if (place) setting(s, place, 139);
      if (stand && /พับ/u.test(text)) {
        c.scale(1.12, 1.12);
        // While a long headline speaks about this side it lies folded, and stands up again as that leaves.
        const flat = i !== later && s.held > 3 ? smooth((s.t - 0.5) / 0.9) * (1 - smooth((s.t - s.held + 0.5) / 1.1))
          : Math.max(Math.sin(Math.PI * smooth(life)), dip);
        foldingStand(s, color, 1 - flat * 0.92);
      } else {
        const rises = stand && /สูง|ยืด|ปรับ/u.test(text);
        c.translate(-270, -350);
        paintAction(c, rises ? "raise-stand" : subject, rises ? 0.08 + 0.7 * raised : 0.2 + 0.58 * raised,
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
    // The name waits in its own place until the picture has made room for it.
    const larger = (cy: number) => { c.translate(cx, cy); c.scale(grown, grown); };
    enter(s, s.held && art ? Math.max(start, Math.min(s.last, start + 0.2)) : start, () => {
      larger(y + h * (!reason && !art ? 0.5 : art ? 0.655 : 0.27));
      if (!reason && !art) write(s, name, 0, 0, 203, aloneSize, { min: Math.min(25, aloneSize), max: 5, lead: 1.28 });
      else write(s, name, 0, 0, 211, nameSize, { min: Math.min(24, nameSize), max: nameMax, lead: 1.24 });
    }, 10);
    if (reason) {
      // Without its own time, the reason follows the name at the pace of the voice.
      const pace = (i === later ? s.total - turn : turn - start) * name.length / Math.max(1, text.length);
      const heard = s.statements?.[i];
      const spoken = heard !== undefined ? Math.max(start + (s.held ? 0.3 : 0), Math.min(s.last, heard)) : Math.min(i === later ? Math.max(start, s.last - 0.1) : Math.max(start, turn - 0.5), start + Math.min(2.2, Math.max(0.3, pace)));
      const ry = y + h * (art ? 0.75 : 0.52), rh = y + h - 14 - ry;
      enter(s, spoken, () => {
        box(c, x + 14, ry, w - 28, rh, 18, color);
        larger(ry + rh / 2 + 1);
        write(s, reason, 0, 0, 187, reasonSize[i], { min: Math.min(23, reasonSize[i]), max: reasonMax(reason), weight: 700, ink: inkFor(color) === "#000000" ? "#0B1220" : "#FFFFFF", lead: 1.26 });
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
  const { lines, goal } = scene, n = lines.length;
  const said = savingLineTimes(scene, s.at), end = said[n - 1];
  const hue = chroma(s.accent) > chroma(s.primary) ? s.accent : s.primary;
  backdrop(s, low ? 520 : 430);
  const isAmount = (line: string) => /[0-9๐-๙]/u.test(line);
  const rowH = low ? 44 : s.held ? 54 : 60;
  // After a headline only the lines it did not cover stand above the total, and the jar keeps its size.
  const from = s.held && s.timed(scene.count) ? savingLinesFrom(scene, s.said, s.held) : 0;
  let y = top + (low ? 10 : s.held ? 6 : 56);
  const spoken = Math.min(said[Math.max(0, lines.findIndex(isAmount))] + (s.held ? 0.04 : 0.35), s.settle - 0.6);
  const total = scene.coins ?? 15;
  // The coins fall alone and the total comes in with its own phrase: a sum on its way would be read as the total.
  // The last coin lies before the picture rests, and never before that phrase.
  const land = Math.min(s.settle, Math.max(Math.min(s.settle - 0.3, spoken + 0.6), end)), paid = land;
  const boxH = low ? 150 : s.held ? 184 : 178, gap = low ? 8 : s.held ? 12 : 18;
  // Until the total comes in, its lines stand larger in the middle of the free room.
  const alone = 1 - smooth((s.t - end + 0.25) / 0.35);
  c.save();
  if (alone) {
    const middle = y + rowH * (lines.length - 2 - from) / 2, grown = 1 + 0.16 * alone;
    c.translate(270, middle + (boxH + gap) / 2 * alone);
    c.scale(grown, grown);
    c.translate(-270, -middle);
  }
  lines.slice(from, -1).forEach((line, i) => {
    const lead = isAmount(line), size = lead ? (low ? 38 : 50) : low ? 31 : 40, weight = lead ? 700 : 600;
    // A long line takes a second row before it turns too small to read.
    const max = layout(c, s.font, line, 460, size, 25, weight, 1).size < 24 ? 2 : 1, tall = max > 1 ? rowH * 0.42 : 0;
    y += tall / 2;
    enter(s, said[from + i], () =>
      write(s, line, 270, y, 460, max > 1 ? Math.min(size, 30) : size, { min: 24, max, lead: 1.2, weight, ink: lead ? mix(hue, "#FFFFFF", dark ? 0.12 : 0) : ink }), 14);
    y += rowH + tall / 2;
  });
  c.restore();
  const boxY = y - rowH * 0.5 + gap;
  // Under the headline the coins fall from the start.
  const begin = s.held ? 0.1 : spoken;
  const landed = s.t < begin ? 0 : Math.min(total, 1 + (total - 1) * clamp((s.t - begin) / (land - begin)) ** 0.9);
  const shown = out((s.t - end) / 0.35), named = smooth((s.t - end) / 0.3);
  if (shown > 0) {
    const beat = 1 + 0.05 * Math.sin(Math.PI * clamp((s.now - paid + 0.12) / 0.45)), mid = boxY + boxH / 2;
    // The amount is said: the box fills with the light of the coins.
    const full = s.held ? smooth((s.now - paid + 0.05) / 0.3) : 0, onHue = inkFor(hue) === "#000000" ? mix(s.bg, "#000000", 0.35) : "#FFFFFF";
    c.save();
    c.globalAlpha *= shown;
    c.translate(270, mid);
    c.scale(beat, beat);
    c.translate(-270, -mid);
    glow(c, 270, mid, 330, 200, ember(hue), (dark ? 0.2 : 0.12) + 0.2 * named);
    box(c, 40, boxY, 460, boxH, 30, dark ? fade(c, 0, boxY, 0, boxY + boxH, mix(s.bg, ember(hue), 0.16), mix(s.bg, "#000000", 0.2)) : "#FFFFFF", hue, 4);
    if (full > 0) {
      c.save();
      c.globalAlpha *= full;
      c.shadowColor = dark ? `${hue}99` : "#0000002B";
      c.shadowBlur = 44;
      box(c, 40, boxY, 460, boxH, 30, fade(c, 40, boxY, 500, boxY + boxH, mix(hue, "#FFFFFF", 0.38), hue, mix(hue, ember(hue), 0.25)), mix(hue, "#FFFFFF", 0.5), 4);
      c.restore();
    }
    const figures = full > 0.5 ? onHue : ink;
    c.font = `800 100px ${s.font}`;
    const size = Math.min(low ? 94 : 112, 41600 / c.measureText(goal.value).width);
    write(s, goal.value, 270, boxY + boxH * (goal.label ? 0.52 + (s.held ? 0.135 : 0.12) * named : 0.52), 430, size, { min: Math.min(40, size), weight: 800, max: 1, ink: figures });
    c.globalAlpha *= named;
    write(s, goal.label, 270, boxY + boxH * (s.held ? 0.255 : 0.235), 400, low ? 29 : 36, { min: 24, weight: 600, max: 1, ink: full > 0.5 ? onHue : mix(ink, hue, 0.35) });
    c.restore();
  }
  const artTop = boxY + boxH + (s.held ? 16 : 40);
  const tall = BOTTOM - 6 - artTop;
  if (s.held) jar(s, 270, BOTTOM - 6, tall + (BOTTOM - 6 - UNDER_TITLE - 16 - tall) * (1 - s.free), total, landed, hue, (boxY + boxH + 4) * s.free);
  else coins(s, 270, BOTTOM - 18, 440, BOTTOM - 18 - artTop, total, landed, true);
  const cheer = clamp((s.now - paid) / 0.7);
  if (cheer > 0) [[70, 0.06, 15], [468, 0.02, 19], [436, 0.3, 11], [108, 0.34, 10]].forEach(([x, dy, r], i) =>
    sparkle(c, x, artTop - 6 + dy * 220, r * pop(cheer * 1.6 - i * 0.12), i % 2 ? hue : "#FFFFFF"));
}

const draw = { value: valueScene, price: priceScene, versus: versusScene, saving: savingScene } as {
  [K in NumberScene["kind"]]: (s: Stage, scene: NumberScene) => void;
};

/** Paints a card that is about a number or a comparison. False when the card is about something else. */
export function paintStudyNumbers(c: Ctx, config: MotionTemplateConfig, p: number, shifted = false, durationMs?: number, around: readonly string[] = []): boolean {
  const raw = config.props?.revealAtMs;
  // Only the two sides of a comparison can be said in the other order.
  const pair = raw?.length === 2 && config.props?.leftText && config.props.rightText;
  let times = raw?.length && raw.every((n, i) => Number.isFinite(n) && n >= 0 && (pair || !i || n >= raw[i - 1])) ? raw : undefined;
  const scene = times && config.props && readNumberScene(config.templateId, config.props);
  const brand = config.brandCi;
  const rates = scene?.kind === "versus" && scene.rates && times?.length === 3 ? times : undefined;
  if (rates) times = [rates[0], rates[2]];
  if (!times || !scene || !brand?.primaryColor || !brand.accentColor || !brand.backgroundColor) return false;
  const total = durationMs && durationMs > 0 ? durationMs / 1000 : 5, result = resultStart(scene, rates ?? times, total * 1000, config.props?.statementAtMs) / 1000;
  const room = Math.max(total * 0.4, total - HOLD - 0.45), noted = noteStart(scene, times, total * 1000) / 1000, latest = Math.max(room, scene.kind === "value" ? noted : result);
  const ink = inkFor(brand.backgroundColor);
  // Under a headline whose end is known the card is all picture first. It takes the room of the
  // headline, and brings in its words, from the first frame without it.
  const held = shifted ? headlineHoldMs(scene, config.titleUntilMs, total * 1000) / 1000 : 0;
  // A result that is said near the end still gets the time to come in.
  const stop = Math.max(total * 0.8, total - HOLD, Math.min(total - 0.15, Math.max(result > room ? result + (scene.kind === "value" ? LANDED : 0.35) : 0, noted > room ? noted + 0.35 : 0))), t = Math.min(clamp(p) * total, stop), low = shifted && !held;
  const said = (i: number, count: number) => Math.min(latest, times.length === count ? times[i] / 1000
    : scene.kind === "value" ? 0 : count < 2 ? 0 : i * Math.min(latest, total * (scene.kind === "saving" ? 0.55 : 0.42)) / (count - 1));
  c.save();
  draw[scene.kind]({
    c, t, now: clamp(p) * total, total, said, held, result,
    pile: scene.kind === "value" && scene.parts ? pileOf(scene.parts.amount, around) : undefined,
    statements: rates ? [rates[1] / 1000, undefined] : scene.kind === "versus" && times.length === 2 + (scene.title ? 1 : 0) ? config.props?.statementAtMs?.map(ms => ms / 1000) : undefined,
    timed: count => times.length === count,
    at: (i, count) => held ? Math.max(said(i, count), held + i * HELD_STEP_MS / 1000) : said(i, count),
    // The jar of a savings card gets smaller, so it can make room for the sum while the headline fades.
    free: held ? smooth((t - held + (scene.kind === "saving" ? 0.2 : 0)) / 0.5) : 1,
    last: Math.max(latest, held), settle: Math.min(stop, total - 0.25),
    top: low ? 276 : 92, low,
    font: `'${brand.fontFamily}', 'Kanit', 'Noto Sans Thai', sans-serif`,
    bg: brand.backgroundColor, primary: brand.primaryColor, accent: brand.accentColor,
    ink: ink === "#FFFFFF" ? "#F8FAFC" : "#111827", dark: ink === "#FFFFFF",
    glass: config.themeId === "apple-bento-glass",
  }, scene);
  c.restore();
  return true;
}
