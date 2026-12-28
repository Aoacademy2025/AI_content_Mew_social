import { motionCopyIsCatalogSample, type MotionSceneProps, type MotionTemplateConfig } from "../lib/motion-broll-catalog";
import { motionQuantities } from "../lib/motion-text";
import { spokenClock } from "../lib/thai-clock";
import { isFirstLookText } from "../lib/look";
import { ownMark } from "../lib/waiting-rows";
import { breakLines as breakSpoken } from "./motion-lines";
import { AMOUNT_SOFT, amountSaid } from "./amount-said";
import { motionClock } from "./motion-reveal";
import { clueKind, paintClue, paintPressClock, paintPressPicture, pressPicture, pressPlace } from "./study-paper-art";

type Surface = CanvasRenderingContext2D;
type Paint = string | CanvasGradient;
const ink = "#151415";
const tau = Math.PI * 2;
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const words = new Intl.Segmenter("th", { granularity: "word" });

function mix(a: string, b: string, t: number) {
  return "#" + [1, 3, 5].map(i => {
    const channel = (c: string) => parseInt(c.slice(i, i + 2), 16);
    return Math.round(channel(a) * (1 - t) + channel(b) * t).toString(16).padStart(2, "0");
  }).join("");
}

// The planner often supplies the entire narration as subtitle and excerpts of
// it in several other slots. Restore connectors and qualifiers between excerpts.
function paperCopy(props: MotionSceneProps, dossier: boolean) {
  let title = props.title?.trim() || "";
  const subtitle = props.subtitle?.trim() || "";
  const key = (s: string) => s.replace(/\s+/g, "").toLowerCase();
  let rows: string[] = [];
  const covered = (s: string) => [title, ...rows].some(line => key(line).includes(key(s)));
  const add = (s?: string) => {
    if (!s?.trim() || covered(s)) return;
    if (!title || key(s).startsWith(key(title))) title = s.trim();
    else rows.push(s.trim());
  };
  props.items?.forEach(add);
  if (subtitle && !covered(subtitle)) {
    const lines = [title, ...rows].filter(Boolean);
    const starts = lines.map((line, i) => {
      const start = subtitle.indexOf(line);
      // A shortened excerpt may omit a conjunction attached to its first word.
      const wordStart = subtitle.lastIndexOf(" ", start) + 1;
      return i && start > 0 && wordStart > subtitle.indexOf(lines[i - 1]) + lines[i - 1].length
        ? wordStart : start;
    });
    if (starts.length && starts.every((start, i) => start >= 0 && (!i || start >= starts[i - 1] + lines[i - 1].length))) {
      const phrases = starts.map((start, i) => subtitle.slice(i ? start : 0, starts[i + 1]).trim());
      if (phrases.length > 1 && phrases[0].length <= 3 && /^\d/.test(phrases[1])) {
        phrases.splice(0, 2, subtitle.slice(0, starts[2]).trim());
      }
      [title, ...rows] = phrases;
    } else if (!lines.some(line => key(subtitle).includes(key(line)))) {
      add(subtitle);
    }
  }
  const captions: string[] = [];
  for (const label of [props.leftText, props.rightText]) {
    if (!label || covered(label) || captions.includes(label)) continue;
    if (dossier && label.length < 24 && (rows.length !== 1 || !captions.length)) captions.push(label);
    else add(label);
  }
  const badge = props.badgeText && !covered(props.badgeText) && !captions.includes(props.badgeText)
    ? props.badgeText : "";
  const header = props.headerText && !covered(props.headerText) && !captions.includes(props.headerText)
    && props.headerText !== badge ? props.headerText : "";
  return { title, rows, header, badge, captions };
}

function randomSequence(seed: number) {
  return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}

// Reuse the same screen of fine paper fibres on every frame, including seeks.
let grain: HTMLCanvasElement | undefined;
function paperGrain(ctx: Surface) {
  if (typeof document === "undefined") return;
  if (!grain) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 384;
    const g = tile.getContext("2d");
    if (!g) return;
    const noise = g.createImageData(384, 384);
    const rand = randomSequence(3817);
    for (let i = 0; i < noise.data.length; i += 4) {
      const value = rand() * 255;
      noise.data[i] = noise.data[i + 1] = noise.data[i + 2] = value;
      noise.data[i + 3] = 31;
    }
    g.putImageData(noise, 0, 0);
    grain = tile;
  }
  const pattern = ctx.createPattern(grain, "repeat");
  if (pattern) {
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, 540, 960);
  }
}

export function paintStudyPaper(ctx: Surface, config: MotionTemplateConfig, p: number, suppress: boolean, durationMs?: number): void {
  const dossier = config.templateId === "paper.evidence-dossier";
  const { title, rows, header, badge, captions } = paperCopy(config.props ?? config, dossier);
  const authored = config.props ?? config;
  const script = authored.copySource === "script";
  const firstLook = isFirstLookText();
  // The number the script itself gives a row. A sentence that is no point of a list has none.
  const markOf = (row: number, text: string) => authored.rowMarks?.[row] || ownMark(text);
  // A card that knows its spoken times carries the whole script of its span, in order.
  const spokenRows = (authored.items ?? []).map((text, i) => ({ text: text.trim(), slot: i + (authored.title?.trim() ? 1 : 0) }));
  const clock = motionClock(config, spokenRows.length + (authored.title?.trim() ? 1 : 0), durationMs);
  const now = p * clock.total;
  const reveal = (start: number, length = .36) => 1 - (1 - clamp((now - start) / length)) ** 3;
  const { primaryColor = "#DC2626", accentColor = "#FDE047", backgroundColor = "#F6F1E3", fontFamily = "Kanit" } = config.brandCi ?? {};
  const lightness = (hex: string) => [1, 3, 5].reduce((sum, i, j) =>
    sum + parseInt(hex.slice(i, i + 2), 16) * [.213, .715, .072][j], 0);
  const primary = mix(primaryColor, "#220f09", Math.max(.22, 1 - 86 / lightness(primaryColor)));
  const accent = mix(accentColor, "#fff6d7", Math.max(.05, (163 - lightness(accentColor)) / 190));
  const paper = mix(backgroundColor, "#fffef6", .68);
  const font = "'" + fontFamily + "', 'Kanit', 'Noto Sans Thai', sans-serif";
  const scale = (ctx.canvas?.width || 540) / 540;
  const smooth = (a: number, b: number) => {
    const x = clamp((p - a) / (b - a));
    return x * x * (3 - 2 * x);
  };
  const land = (a: number, b: number) => 1 - (1 - clamp((p - a) / (b - a))) ** 3;

  function at(x: number, y: number, angle = 0, zoom = 1, opacity = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(zoom, zoom);
    ctx.globalAlpha *= clamp(opacity);
  }
  function shadow(blur = 0, dy = 0, color = "#301b0a59") {
    ctx.shadowBlur = blur * scale;
    ctx.shadowOffsetX = dy * .44 * scale;
    ctx.shadowOffsetY = dy * scale;
    ctx.shadowColor = color;
  }
  function gradient(g: CanvasGradient, colors: string[]) {
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
    return g;
  }
  function wash(w: number, h: number, ...colors: string[]) {
    return gradient(ctx.createLinearGradient(0, 0, w, h), colors);
  }
  function box(x: number, y: number, w: number, h: number, color: Paint) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
  function dot(x: number, y: number, r: number, color: Paint) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, tau);
    ctx.fillStyle = color;
    ctx.fill();
  }
  function stroke(color: string, width = 1) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  function line(x: number, y: number, u: number, v: number, color = ink, width = 1) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(u, v);
    stroke(color, width);
  }
  function shape(d: string, color: Paint = ink) {
    if (typeof Path2D === "undefined") return;
    ctx.fillStyle = color;
    ctx.fill(new Path2D(d));
  }
  function tear(x: number, y: number, w: number, h: number, color: Paint, rough: number, depth = 1) {
    const rand = randomSequence(2539 + Math.round(w * h));
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    for (let side = 0; side < 4; side++) {
      const count = Math.ceil((side % 2 ? h : w) / 4);
      for (let j = 0; j <= count; j++) {
        const f = j / count;
        const d = rough * (rand() - .5 + .26 * Math.sin(f * 17 + side) + .17 * Math.sin(f * 47));
        if (side === 0) ctx.lineTo(w * f, d);
        if (side === 1) ctx.lineTo(w + d * .6, h * f);
        if (side === 2) ctx.lineTo(w * (1 - f), h + d);
        if (side === 3) ctx.lineTo(d * .6, h * (1 - f));
      }
    }
    ctx.closePath();
    shadow(8 * depth, 5 * depth);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }
  function tape(x: number, y: number, angle: number, w: number) {
    at(x, y, angle);
    tear(-w / 2, -14, w, 28, "#e7cf96e0", 4, .32);
    for (let i = -12; i <= 12; i++) line(2 - w / 2, i, w / 2 - 2, i + .5, i % 3 ? "#fff6da4d" : "#79532920", .52);
    ctx.restore();
  }
  function desk() {
    const rand = randomSequence(2345);
    const kraft = dossier ? "#b67e44" : "#a28e6a";
    box(0, 0, 540, 960, wash(480, 960, "#e0c59c", kraft));
    for (let i = 0; i < 2; i++) {
      at(270, 480 + (i ? -4 : 6) * p, i ? .109 : -.157);
      tear(-335, i ? -417 : -494, 625, 906, i ? mix(backgroundColor, kraft, .29) : kraft, 10);
      for (let x = -320; x < 278; x += 124) {
        line(x, -389, x, 462, "#583a2238");
        for (let y = -382; y < 462; y += 6) line(x + 4, y, x + 81 + rand() * 38, y, "#4e301d36", 1.8);
      }
      ctx.restore();
    }
    box(0, 0, 540, 960, wash(380, 830, "#341b0955", "#402a1200", "#6b300e26"));
  }

  function setFont(size: number, weight: number) {
    ctx.font = weight + " " + size + "px " + font;
  }
  const width = (text: string) => ctx.measureText(text).width;
  // Balance by measured width. Break at a word boundary, keeping Thai combining
  // marks and decimal values intact even when a line must fit a narrow clipping.
  function split(text: string, ratio = .5) {
    const target = width(text) * ratio;
    let best = Infinity;
    let index = 0;
    for (const part of words.segment(text)) {
      const i = part.index;
      if (!i || !part.isWordLike || /[\d.,]$/.test(text.slice(0, i)) && /^\d/.test(part.segment)) continue;
      const penalty = /\s$/.test(text.slice(0, i)) ? 0 : target * .13;
      const distance = Math.abs(width(text.slice(0, i).trim()) - target) + penalty;
      if (distance < best) {
        best = distance;
        index = i;
      }
    }
    return index ? [text.slice(0, index).trim(), text.slice(index).trim()] : [text];
  }
  function fit(text: string, w: number, max: number, weight: number) {
    setFont(max, weight);
    return max * Math.min(1, w / Math.max(1, width(text)));
  }
  function label(text: string, x: number, y: number, w: number, max: number, weight = 700, color = ink, left = false) {
    if (!text) return;
    const size = fit(text, w, max, weight);
    setFont(size, weight);
    ctx.textAlign = left ? "left" : "center";
    ctx.fillStyle = color;
    ctx.fillText(text, x, y + size * .31, w);
  }
  function mark(x: number, y: number, w: number, h: number, k: number) {
    if (k <= 0) return;
    const rand = randomSequence(3134);
    at(x, y, -.017);
    ctx.globalCompositeOperation = "multiply";
    const span = w * k;
    ctx.beginPath();
    ctx.moveTo(-3, h / 2);
    ctx.lineTo(1, -h / 2 + 1);
    ctx.lineTo(span + 3, -h / 2);
    ctx.lineTo(span, h / 2 - 1);
    ctx.fillStyle = accent;
    ctx.fill();
    for (let i = 0; i < 20; i++) {
      const dy = (i % 2 ? 1 : -1) * (h / 2 + rand() * 4 - 3);
      line(rand() * 6 - 4, dy + 1, span + rand() * 6 - 2, dy, accentColor + "70", rand() * 2);
    }
    ctx.restore();
  }
  function pencil(x: number, y: number, w: number, k: number) {
    if (!k) return;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + w * k * .45, y - 4 * k, x + w * k, y - Math.sin(k * Math.PI) * 3);
    stroke(primary, 3.1);
    if (k > .8) line(x + 7, y + 3, x + (k - .8) * 4.8 * w, y + 1, primary, 1.2);
  }
  const number = /\d+(?:[.,]\d+)*(?:\s?%)?/;
  function headlineType(text: string, top: number, h: number) {
    const value = number.exec(text);
    const before = value && text.slice(0, value.index).trim();
    const after = value && text.slice(value.index + value[0].length).trim();
    const metric = value && before && after && before.length <= 10 && after.length <= 24
      && /\s/.test(text[value.index + value[0].length] ?? "");
    const k = smooth(.065, .21);
    let x = 270;
    let y = top + h * .5;
    let span: number;
    let size: number;
    if (metric) {
      y = top + h * .27;
      span = 208;
      x = 363;
      size = fit(value[0], span, Math.min(110, h * .51), 800);
      label(before, 146, y + 5, 178, Math.min(79, h * .38), 800);
      label(after, 270, top + h * .76, 423, Math.min(79, h * .36), 800);
      mark(x - span / 2 - 9, y + 5, span + 18, size * .84, k);
      label(value[0], x, y, span, size, 800);
    } else {
      setFont(78, 800);
      const parts = width(text) > 508 ? split(text) : [text];
      const lines = parts.flatMap(part => width(part) > 1050 ? split(part) : [part]);
      const focus = Math.max(0, lines.findIndex(s => number.test(s)));
      const step = Math.min(96, h / lines.length);
      size = Math.min(90, step * .74, ...lines.map(s => fit(s, 406, 90, 800)));
      setFont(size, 800);
      y += (focus - (lines.length - 1) / 2) * step;
      const phrase = lines[focus];
      const match = number.exec(phrase);
      span = width(match?.[0] ?? phrase);
      if (match) x += width(phrase.slice(0, match.index)) + span / 2 - width(phrase) / 2;
      mark(x - span / 2 - 6, y + 5, span + 12, size * .89, k);
      lines.forEach((s, i) => label(s, 270, y + (i - focus) * step, 406, size, 800));
    }
    const circle = smooth(.18, .315);
    if (!value && span) {
      pencil(x - span / 2, y + size * .58, span, circle);
    } else if (circle && span) {
      at(x, y + (metric ? 3 : 0), metric ? -.067 : -.032);
      ctx.beginPath();
      ctx.ellipse(0, 0, span / 2 + 17, size * (metric ? .51 : .615) + 4, 0, -1.36, -1.36 + circle * tau * 1.115);
      stroke(primary, 3.6);
      ctx.restore();
    }
  }

  /** The press picture of a story that has no time of day. The sample text of the catalog keeps its eyes. */
  function pressCut(y: number, h: number, story: string) {
    const kind = motionCopyIsCatalogSample(config) ? "eyes" : pressPicture(story);
    if (kind === "eyes") return portrait(y, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(52, y, 436, h);
    ctx.clip();
    ctx.translate(52, y);
    paintPressPicture(ctx, 436, h, kind, now);
    ctx.restore();
  }

  // An original two-ink illustration. The hair, irises and screen move on
  // separate planes within a fixed press crop.
  function portrait(y: number, h: number) {
    const z = 1.11 - .1 * smooth(.04, .68);
    at(270, y + h / 2);
    ctx.beginPath();
    ctx.rect(-218, -h / 2, 436, h);
    ctx.clip();
    box(-220, -h / 2, 440, h, ink);
    at(0, 0, 0, z * Math.max(1, h / 226));
    ctx.translate(-218, -75);
    shape("M-10 -90 H390 L355 78 321 199 192 290 29 180Z", wash(347, 35, "#958f81", "#efe6d2", "#b6afa1"));
    shape("M10 -10 L289 30 257 75 200 78 117 56 43 90 48 151Z M264 84 L317 67 270 173 244 162Z", "#878072");
    shape("M261 80 L270 91 260 153 278 173 264 175 250 158Z M315 164 L352 62 372 34 345 142Z", "#f8eed9");
    shape("M280 74 L263 95 252 158 277 173 256 155 268 98Z M137 95 Q184 115 217 92 Q191 113 137 95");
    for (let i = 0; i < 2; i++) {
      at(i ? 357 : 93, i ? 54 : 51, i ? -.075 : .064);
      if (i) ctx.scale(-.72, 1);
      shape("M7 1 Q46 4 119 31 Q37 58 7 1Z", "#fff8e6");
      ctx.save();
      if (typeof Path2D !== "undefined") ctx.clip(new Path2D("M7 1 Q46 4 119 31 Q37 58 7 1Z"));
      const gaze = (i ? -1 : 1) * (5 - 8 * smooth(.16, .41));
      at(68 + gaze, 15);
      dot(0, 0, 23, ink);
      dot(0, 0, 18, "#4c4944");
      for (let j = 0; j < 21; j++) {
        ctx.rotate(tau / 21);
        line(0, 10, 0, 17, "#b1ac996d", 1.4);
      }
      dot(0, 0, 12, "#080808");
      dot(i ? 10 : -10, 4, 4.5, "#fff9ef");
      dot(i ? -5 : 5, 9, 1.9, "#fff9ef");
      ctx.restore();
      ctx.restore();
      shape("M-18 -11 Q46 -7 130 28 L106 23 122 34 Q55 10 20 9 Q36 34 71 38 Q34 38 10 9Z M-11 -19 Q37 -20 90 8 Q37 -13 -11 -19 M-28 -43 Q21 -40 136 14 L124 20 59 -4Z");
      ctx.restore();
    }
    ctx.translate(5 * smooth(.05, .8), 0);
    shape("M-45 -142 H493 V206 H351 Q381 91 358 60 L329 73 Q370 25 356 -12 Q344 34 291 48 Q313 31 315 5 Q289 52 239 79 Q284 30 267 -32 Q259 18 219 43 L236 7 Q197 33 148 33 Q201 20 211 -18 Q149 33 77 32 L121 9 Q73 30 57 85 L53 37 27 106 -8 54 -17 146 -45 130Z");
    shape("M240 -20 Q201 58 127 53 Q188 41 240 -20 M285 -55 Q327 21 226 91 Q290 34 285 -55 M117 -25 Q41 39 44 127 Q33 53 117 -25 M385 -35 Q393 40 330 97 Q374 40 385 -35");
    for (let i = 0; i < 26; i++) {
      const x = 47 + i * 15;
      line(x, -33, x - 31, 8 + Math.sin(i) * 11, "#eae0d048", i % 3 ? 1 : 2);
    }
    ctx.restore();
    at(0, 0, .28);
    for (let i = -310; i < 310; i += 3.6) {
      line(i, -310, i, 310, "#19161162", 1.4);
      line(-310, i, 310, i, "#1916115c", 1.1);
    }
    ctx.restore();
    ctx.restore();
  }

  function newspaper() {
    const arrive = land(0, .13);
    at(270, 473 + 30 * (1 - arrive) - 5 * smooth(.3, .8), -.026 + .014 * smooth(.1, .98),
      1.017 - .024 * smooth(.02, .31) + .016 * smooth(.51, 1));
    ctx.translate(-270, -470);
    tear(26, 61, 490, 824, "#fffef8", 10, 1.5);
    tear(27, 55, 486, 821, wash(418, 845, "#fffffb", paper, mix(paper, backgroundColor, .45)), 10, .24);
    tape(270, 54, .04, 136);
    if (!suppress) {
      at(72, 110, -.21);
      for (const r of [20, 14, 7]) {
        ctx.beginPath();
        ctx.ellipse(0, 0, r, 20, 0, 0, tau);
        stroke(ink, r === 20 ? 2 : 1.2);
      }
      for (const dy of [-10, 0, 10]) {
        const w = Math.sqrt(400 - dy * dy);
        line(-w, dy, w, dy);
      }
      ctx.restore();
      ctx.letterSpacing = ".8px";
      label(header, 108, 111, badge ? 252 : 375, 20, 700, ink, true);
      ctx.letterSpacing = "0px";
      if (badge) {
        box(372, 93, 115, 33, primary);
        label(badge, 429, 110, 105, 18, 700, "#ffffff");
      }
      line(52, 144, 487, 144, ink, 4);
      line(52, 150, 487, 150);
    }
    const top = suppress ? 238 : 161;
    const cutline = rows.length > 2 && rows[rows.length - 1] === (config.props ?? config).subtitle ? rows.pop() : "";
    const body = Math.min(suppress ? 312 : 338, rows.length * 97);
    const bottom = 836 - body - (cutline ? 31 : 0);
    const photoY = top + (title ? Math.min(rows.length ? 235 : 305, (bottom - top) * .57) : 0);
    if (title) headlineType(title, top, photoY - top);
    pressCut(photoY + 5, bottom - photoY - 18, [title, ...rows].join(" "));
    if (cutline) label(cutline, 270, bottom + 3, 429, 18, 600);
    const start = 836 - body;
    line(53, start, 487, start, ink, 2);
    rows.forEach((text, i) => {
      const h = body / rows.length;
      const y = start + (i + .5) * h;
      const t = i === 0 ? -.08 : .11 + i * .42 / Math.max(2, rows.length - 1);
      const k = land(t, t + .1);
      if (i) line(54, start + i * h, 486, start + i * h, "#44332380");
      if (!k) return;
      at(12 * (1 - k), y, 0, 1, k);
      const max = Math.min(32, h * .39);
      setFont(max, 700);
      const parts = width(text) > 434 ? split(text, .575) : [text];
      const size = Math.min(max, h / parts.length * .66, ...parts.map(s => fit(s, 368, max, 700)));
      const dy = size * 1.29;
      const indexY = -(parts.length - 1) * dy / 2;
      if (/^\d+[.)]\s/u.test(text)) dot(76, indexY, 5, primary);
      else label(String(i + 1).padStart(2, "0"), 76, indexY, 43, 30, 800, primary);
      parts.forEach((s, j) => {
        const cy = (j - (parts.length - 1) / 2) * dy;
        setFont(size, 700);
        const m = number.exec(s);
        const sweep = smooth(Math.max(.18, t + .053), Math.max(.28, t + .16));
        if (m || (j === 0 && !number.test(text))) {
          const x = 114 + (m ? width(s.slice(0, m.index)) : 0);
          const span = Math.min(width(s) - x + 114, m ? Math.max(width(m[0]), 145) : width(s.split(" ")[0]) || 120);
          if (i % 2 && !m) pencil(x, cy + size * .52, span, sweep);
          else {
            mark(x - 3, cy + 2, span + 7, size * .97, sweep);
            if (i === rows.length - 1) pencil(x, cy + size * .54, span, smooth(.68, .78));
          }
        }
        label(s, 114, cy, 369, size, 700, ink, true);
      });
      ctx.restore();
    });
    line(52, 837, 487, 837, ink, 3);
    ctx.restore();
  }

  // Monochrome film stills drawn in a 182 x 132 gate. The same figure
  // appears in a corridor, on a rooftop and in a close-up against the light.
  function still(i: number, t: number) {
    const rand = randomSequence(314 + i);
    const scene = i % 3;
    at(91, 66, 0, 1.12 - .105 * smooth(t, t + .45));
    ctx.translate(-91, -66);
    box(-8, -8, 200, 148, wash(175, 65, "#504c47", "#fffbea", "#9e9b91"));
    if (scene === 0) {
      shape("M0 0H182V132H0Z M62 9V114H125V9Z", "#292828");
      box(65, 9, 57, 103, wash(132, 55, "#3a3835", "#e0dbcf", "#fffcee"));
      shape("M68 110 L116 110 164 132 25 132Z", "#dbd6ca");
      shape("M65 10 L95 23 95 99 65 110Z", "#55514c");
      for (const x of [2, 13, 43, 54, 126, 135, 158, 176]) {
        box(x, 0, 5, 132, "#111010");
        line(x - 1, 0, x - 1, 132, "#a7a49b");
      }
      for (let j = 0; j < 4; j++) line(55, 3 + 4 * j, 130, 3 + 4 * j, "#403b35", 2);
    } else {
      dot(110, 48, 31, "#fffef1");
      for (let layer = 0; layer < 3; layer++) {
        for (let x = -6; x < 184;) {
          const w = 9 + rand() * 21;
          const y = 43 + layer * 24 + rand() * 48;
          box(x, y, w, 134 - y, ["#969187", "#55514d", "#211f1f"][layer]);
          line(x + 4, y, x + 4, y - rand() * 20, "#544d49");
          for (let a = x + 3; a < x + w - 3; a += 5) {
            for (let b = y + 3; b < 132; b += 7) if (rand() > .54) box(a, b, 2.5, 3, "#fffae29e");
          }
          x += w;
        }
      }
      for (const x of [1, 11, 165, 173]) line(x, 0, x, 132, "#161514", 6);
      for (const y of [15, 86, 100]) line(0, y, 182, y - 8, ink, 3);
      shape("M0 122 L182 111 V132 H0Z");
    }
    for (let j = 0; j < 100; j++) {
      const x = rand() * 182, y = rand() * 132;
      line(x, y, x + 1, y + rand() * 33, "#fffbe52a", .6);
    }
    at(scene === 0 ? 97 : 94, scene === 2 ? 50 : 48, 0, [1, 1.21, 3.35][scene]);
    if (scene === 1) ctx.scale(-1, 1);
    shape("M-4 6 Q-14 3 -10 -8 Q-4 -18 5 -12 L10 -8 8 -6 10 -3 9 -2 12 2 9 3 8 7 3 7 3 10 12 9 11 13 Q18 16 19 27 L24 41 20 43 12 32 11 39 15 48 12 49 12 72 20 77 20 80 7 79 1 50 -7 65 -12 76 -10 80 -22 80 -16 73 -13 56 -9 44 -22 47 -15 26 -24 39 -27 38 -18 17 -10 13 -11 9 -4 10Z", "#090909");
    shape("M-10 -4 Q-7 -17 6 -11 L-4 -9Z M-12 12 L4 11 -12 14 -19 24Z M10 15 L15 26 13 28Z M-14 38 L-1 24 -4 33Z", "#6c6861");
    line(1, 11, 10, 10, "#fff9e6", .8);
    ctx.restore();
    if (scene === 2) {
      for (let j = 0; j < 5; j++) line(0, 40 + j * 28, 182, -28 + j * 28, "#12111080", 8);
    }
    ctx.restore();
  }

  function pin(x: number, y: number, k: number) {
    if (!k) return;
    at(x, y, 0, 1 + (1 - k) * .6, k);
    shadow(5, 4, "#230802a0");
    dot(1, 2, 11, mix(primary, ink, .6));
    shadow();
    dot(0, 0, 11, gradient(ctx.createRadialGradient(-4, -5, 0, -4, -5, 17),
      [mix(primaryColor, "#ffffff", .6), primaryColor, primary, mix(primary, ink, .6)]));
    dot(-3.5, -4.5, 2.3, "#ffffffa0");
    ctx.restore();
  }
  function thread(x: number, y: number, u: number, v: number, k: number) {
    if (!k) return;
    ctx.save();
    ctx.beginPath();
    for (let j = 0; j <= Math.ceil(k * 60); j++) {
      const a = Math.min(k, j / 60);
      const sag = (33 + 20 * (1 - k)) * Math.sin(Math.PI * a);
      ctx.lineTo(x + (u - x) * a, y + (v - y) * a + sag);
    }
    shadow(2, 2);
    stroke(mix(primary, ink, .33), 4);
    shadow();
    ctx.setLineDash([2, 3]);
    stroke(mix(primaryColor, "#fff9ed", .43), 1.6);
    ctx.restore();
  }
  type Curve = (t: number) => [number, number];
  const bend = (...points: [number, number][]): Curve => t => {
    let line = points;
    while (line.length > 1) line = line.slice(1).map((b, i) => [line[i][0] + (b[0] - line[i][0]) * t, line[i][1] + (b[1] - line[i][1]) * t]);
    return line[0];
  };
  const between = (a: Curve, b: Curve, k: number): Curve => t => {
    const [x, y] = a(t), [u, v] = b(t);
    return [x + (u - x) * k, y + (v - y) * k];
  };
  /** Red twine along a free curve, drawn from its start up to k. */
  function twine(curve: Curve, k: number, loose = false) {
    if (k <= .01) return;
    ctx.save();
    ctx.beginPath();
    for (let j = 0; j <= 48; j++) ctx.lineTo(...curve(k * j / 48));
    shadow(3, 3);
    stroke(mix(primary, ink, .33), 5);
    shadow();
    ctx.setLineDash([2.4, 3.4]);
    stroke(mix(primaryColor, "#fff9ed", .4), 2);
    ctx.restore();
    if (loose) dot(...curve(k), 4, mix(primary, ink, .33));
  }
  function photo(i: number, dir: number, t: number) {
    shadow(9, 6);
    box(-101, -8, 202, 183, "#fffef9");
    shadow();
    at(-91, 4);
    ctx.beginPath();
    ctx.rect(0, 0, 182, 132);
    ctx.clip();
    still(i, t);
    ctx.restore();
    if (captions[i]) label(captions[i], 0, 154, 178, 22);
    else {
      line(-65, 151, 65, 151);
      line(-42, 158, 42, 158);
    }
    tape(dir * 62, 4, dir * .35, 74);
  }
  function slip(text: string, w: number, h: number, t: number) {
    const half = h / 2;
    tear(-w / 2, -half, w, h, "#fffdf2", 6, .53);
    const prefix = /^([^:：]{1,24})[:：]\s*(.+)$/u.exec(text);
    const inner = w - 21;
    const heading = prefix ? Math.min(43, h * .29) : 0;
    if (prefix) {
      label(prefix[1], 0, -half + heading * .64, inner, heading * .54, 700, primary);
      line(-w * .35, -half + heading + 5, w * .35, -half + heading + 5, "#92796399");
    }
    const body = prefix?.[2] ?? text;
    setFont(34, 700);
    const metric = /(?:ทุก\s*)?\d+(?:[.,]\d+)*(?:%|\s+\S{1,4})?$/u.exec(body);
    const parts = metric && metric.index > 0 && width(body) > inner
      ? [body.slice(0, metric.index).trim(), metric[0]]
      : width(body) > inner * 1.12 ? split(body) : [body];
    const lines = parts.flatMap(part => width(part) > inner * 1.63 ? split(part) : [part]);
    const step = Math.min(48, (h - heading - 9) / lines.length);
    const focus = number.test(body) ? lines.findIndex(s => number.test(s)) : lines.length - 1;
    lines.forEach((s, i) => {
      const y = heading / 2 + step * (i - (lines.length - 1) / 2);
      const bold = number.test(s) && s.length < 8;
      const max = Math.min(bold ? 46 : 35, step * (bold ? .96 : .77));
      const size = fit(s, inner, max, bold ? 800 : 700);
      setFont(size, bold ? 800 : 700);
      const span = width(s);
      if (i === focus) mark(-span / 2 - 4, y + 3, span + 9, size * .87, smooth(t + .112, t + .203));
      label(s, 0, y, inner, size, bold ? 800 : 700);
    });
  }
  function folder() {
    at(270, 476 + 15 * (1 - smooth(.03, .49)), .013 - .02 * smooth(.08, .69),
      1.023 - .032 * smooth(.03, .58) + .017 * smooth(.65, 1));
    ctx.translate(-270, -480);
    shadow(13, 8);
    shape("M16 98 H318 L345 54 Q351 45 364 45 H494 Q509 45 509 59 V902 H16Z", wash(380, 830, "#c79651", "#f0cb8c", "#bf8345"));
    shadow();
    box(24, 100, 478, 788, "#b28349");
    box(28, 94, 476, 789, "#fffef6");
    box(32, 96, 477, 790, wash(420, 866, paper, mix(backgroundColor, "#f7e9c3", .62)));
    for (let x = 46; x < 504; x += 23) for (let y = 109; y < 878; y += 23) dot(x, y, 1, "#75553138");
    if (!suppress) {
      for (let i = 0; i < 40; i++) box(357 + i * 3, 58, i % 3 ? 1 : 2.3, 25, ink);
      if (header) {
        at(137, 104, -.035);
        tear(-102, -22, 204, 44, ink, 4, .8);
        ctx.letterSpacing = "1.1px";
        label(header, 0, 0, 187, 18, 700, "#fffdf3");
        ctx.restore();
      }
    }
    const top = suppress ? 240 : 142;
    setFont(46, 800);
    const parts = width(title) > 590 ? split(title) : [title];
    const lines = parts.flatMap(part => width(part) > 814 ? split(part) : [part]);
    const height = title ? Math.max(75, lines.length * 54) : 0;
    lines.forEach((text, i) => label(text, 270, top + (i + .5) * height / lines.length,
      434, lines.length > 1 ? 38 : 46, 800));
    const start = top + height;
    line(51, start, 489, start, ink, 2);
    const pins: { x: number; y: number; t: number }[] = [];
    const count = rows.length || 2;
    const available = 860 - start - (badge ? 44 : 0);
    const unit = available / count;
    for (let i = 0; i < count; i++) {
      const dir = i % 2 ? 1 : -1;
      const t = i ? .17 + (i - 1) * .29 / Math.max(1, count - 2) : -.115;
      const k = land(t, t + .11);
      const wide = count === 1 || !rows.length;
      const size = Math.min(wide ? 1.69 : 1.02, unit / 204);
      const x = wide ? 270 + (count === 1 ? -8 : dir * 43) : 270 + dir * 126;
      const y = start + (i + .5) * unit - (count === 1 ? unit * .22 : 0) - 75 * size;
      // Anchor the thread at the edge of a full-size print, clear of the face.
      pins.push({ x: wide ? x + (count === 1 ? -38 : 40) * size : x, y, t });
      if (!k) continue;
      at(x + dir * 24 * (1 - k), y - 36 * (1 - k), dir * (.075 + .07 * (1 - k)), size * (1 + .12 * (1 - k)), k);
      photo(i, dir, t);
      ctx.restore();
      if (rows[i]) {
        const a = land(t + .043, t + .135);
        const noteY = count === 1 ? start + unit * .79 : y + size * 88;
        const noteX = count === 1 ? 284 : 270 - dir * 115;
        at(noteX + dir * 12 * (a - 1), noteY, -dir * .028, 1, a);
        slip(rows[i], count === 1 ? 371 : 224, count === 1 ? unit * .29 : Math.min(152, unit * .705), t);
        ctx.restore();
        if (count === 1) pins.push({ x: 133, y: noteY - unit * .145 + 8, t: .24 });
      }
    }
    for (let i = 1; i < pins.length; i++) {
      const a = pins[i - 1], b = pins[i];
      thread(a.x, a.y, b.x, b.y, smooth(b.t + .035, b.t + .151));
    }
    for (const { x, y, t } of pins) pin(x, y, land(t + .062, t + .11));
    const stamp = land(.64, .73);
    if (badge && stamp) {
      at(386, 848, -.115, 1 + .45 * (1 - stamp), stamp);
      ctx.strokeStyle = primary;
      ctx.lineWidth = 3;
      ctx.strokeRect(-91, -23, 182, 46);
      ctx.lineWidth = 1;
      ctx.strokeRect(-86, -18, 172, 36);
      ctx.letterSpacing = "2px";
      label(badge, 0, 0, 159, 27, 700, primary);
      ctx.restore();
    }
    ctx.restore();
  }

  type Line = { text: string; size: number; value: boolean }[];
  /** The figure or time of day a phrase turns on. */
  /** When the figure of a line is said. Its marks come with the voice, and until then it stands there softly. */
  function amountComes(text: string, from: number, next: number) {
    const figure = firstLook || !clock.spoken ? null : valueOf(text);
    return figure ? amountSaid(text, figure.index, from, next) : from;
  }
  function softly(amount: boolean, said: number, draw: () => void) {
    if (!amount || firstLook || !clock.spoken || now >= said + .12) return draw();
    ctx.save();
    ctx.globalAlpha *= AMOUNT_SOFT + (1 - AMOUNT_SOFT) * clamp((now - said + .1) / .22);
    draw();
    ctx.restore();
  }
  function valueOf(whole: string) {
    // "เบาะแสที่ 1 หน้าต่างเปิดอยู่": the row's place in the list is no figure of it.
    const skip = !firstLook && ownMark(whole) ? /^\D*\d+/u.exec(whole)![0].length : 0;
    const text = whole.slice(skip);
    const time = spokenClock(text);
    if (time) return { ...time, index: time.index + skip };
    const found = /\d+\s*ใน\s*\d+(?:\s*(?:คน|ร้าน|ราย|ครั้ง|ข้อ|บ้าน))?/u.exec(text) ?? motionQuantities(text)[0]
      ?? /[฿$]?\d[\d.,:]*(?:\s*%|\s?\p{Script=Thai}{1,9}(?=\s|$))?/u.exec(text);
    // "เบาะแสที่ 2" counts nothing: the number stays in the line.
    if (found && /(?<!\s|วัน)ที่ ?$/u.test(text.slice(0, skip + found.index!)) && /^\d+$/u.test(found[0].trim())) return null;
    if (!found) return null;
    // "118 อยู่เลย", "1441 ทันที": these count nothing.
    const said = firstLook ? found[0] : found[0].replace(/(\d)\s?(?:อยู่|แล้ว|เลย|ทันที|นะ|ครับ|ค่ะ|คะ|เอง)+$/u, "$1");
    return { text: said.trim(), index: skip + found.index! + found[0].length - found[0].trimStart().length };
  }
  function breakLines(text: string, w: number, max: number, h: number) {
    setFont(max, 800);
    return breakSpoken(text, width, { width: w, height: h, max });
  }
  /** Set a phrase as large as it fits, its figure or time biggest of all. */
  function typeset(text: string, w: number, max: number, h: number): Line[] {
    const plain = (s: string, size: number, room: number): Line[] => {
      const set = breakLines(s, w, size, room);
      return set.lines.map(line => [{ text: line, size: set.size, value: false }]);
    };
    const value = valueOf(text);
    if (!value) return plain(text, max, h);
    const before = text.slice(0, value.index).trim();
    const after = text.slice(value.index + value.text.length).trim();
    const big = max * 1.2, small = max * .82;
    const row = (parts: Line) => {
      const total = parts.reduce((sum, part) => { setFont(part.size, 800); return sum + width(part.text); }, 0) + gapOf(parts) * (parts.length - 1);
      const k = Math.min(1, (parts.length > 1 ? w : w - 26) / total);
      return { k, line: parts.map(part => ({ ...part, size: part.size * k })) };
    };
    const figure = { text: value.text, size: big, value: true };
    const lead = { text: before, size: small, value: false }, tail = { text: after, size: small, value: false };
    const single = row([...before ? [lead] : [], figure, ...after ? [tail] : []]);
    if (single.k >= .74 || !before && !after) return [single.line];
    if (!after) return [...plain(before, small, h * .5), row([figure]).line];
    const last = row([figure, tail]);
    const close = last.k >= .72 ? [last.line] : [row([figure]).line, ...plain(after, small, h * .4)];
    return before ? [...plain(before, small, h * .4), ...close] : close;
  }
  const gapOf = (parts: Line) => Math.max(...parts.map(part => part.size)) * (parts.some(part => part.value) ? .26 : .13);
  const lineHeight = (line: Line) => Math.max(...line.map(part => part.size)) * 1.3;

  // A story from the script: its lead-in flies up to become the kicker, the next
  // phrase is the headline, and the figure or time in it is marked by hand.
  function pressCard() {
    const list: { text: string; at: number; mark?: string }[] = clock.spoken
      ? [...(authored.title?.trim() ? [{ text: authored.title.trim(), at: clock.at[0] }] : []), ...spokenRows.map((row, i) => ({ text: row.text, at: clock.at[row.slot], mark: markOf(i, row.text) }))]
      : [title, ...rows].filter(Boolean).map((text, i, all) => ({ text, at: i * Math.min(clock.total * .5, 1.1 * (all.length - 1)) / Math.max(1, all.length - 1), mark: markOf(authored.items?.indexOf(text) ?? -1, text) }));
    const story = list.map(item => item.text).join(" ");
    const [first, ...others] = list;
    if (!first) return;
    const leads = others.length > 0 && first.text.length <= 28 && !valueOf(first.text)
      && (others.length === 1 || others.slice(0, 2).some(item => valueOf(item.text)) || /^(?:ข่าว|ด่วน|ประกาศ|อัปเดต|อัพเดต|รายงาน|สรุป|แจ้ง)/u.test(first.text));
    const count = !leads ? 0 : others[1] && !valueOf(others[0].text) && valueOf(others[1].text) ? 2 : 1;
    const heads = leads ? others.slice(0, count) : [first];
    const rest = others.slice(count);

    const arrive = 1 - (1 - clamp(now / .55)) ** 3;
    at(270, 473 + 26 * (1 - arrive) - 4 * smooth(.3, .8), -.026 + .014 * smooth(.02, .8), 1.012 - .012 * smooth(.02, .31) + .012 * smooth(.4, 1));
    ctx.translate(-270, -470);
    tear(26, 61, 490, 824, "#fffef8", 10, 1.5);
    tear(27, 55, 486, 821, wash(418, 845, "#fffffb", paper, mix(paper, backgroundColor, .45)), 10, .24);
    tape(270, 54, .04, 136);
    let y = suppress ? 246 : 166;
    if (!suppress) {
      at(74, 111, -.21);
      for (const r of [20, 14, 7]) { ctx.beginPath(); ctx.ellipse(0, 0, r, 20, 0, 0, tau); stroke(ink, r === 20 ? 2 : 1.2); }
      for (const dy of [-10, 0, 10]) { const w = Math.sqrt(400 - dy * dy); line(-w, dy, w, dy); }
      ctx.restore();
      ctx.letterSpacing = ".8px";
      label(header || "NEWS", 110, 112, 375, 22, 700, ink, true);
      ctx.letterSpacing = "0px";
      line(52, 144, 487, 144, ink, 4);
      line(52, 150, 487, 150);
    }
    const nextAt = (item: { at: number }) => list[list.indexOf(item as typeof list[number]) + 1]?.at ?? clock.total;
    const blocks = heads.map(item => ({ ...item, said: amountComes(item.text, item.at, nextAt(item)), lines: typeset(item.text, 424, heads.length > 1 || leads ? 82 : 92, 250) }));
    const headH = blocks.reduce((sum, block) => sum + block.lines.reduce((h, l) => h + lineHeight(l), 0), 0);
    const kickerH = leads ? 58 : 0;
    const floor = 838;
    const rowH = rest.length ? Math.min(92, Math.max(60, (floor - y - kickerH - headH - 190) / rest.length)) : 0;
    const squeeze = Math.min(1, (floor - y - kickerH - rest.length * rowH - 170) / headH);
    const zone = y + kickerH;
    const headEnd = zone + headH * squeeze + 12;
    // The lead-in flies up as the headline is said and uncovers it on the way.
    const clears = leads ? Math.max(first.at + .5, heads[0].at) : 0;
    const move = leads ? reveal(clears - .36, .36) : 1;
    const opening = y + 196;
    let wiped = 0;

    if (leads) {
      // One label, first as the opening headline and then as the kicker.
      setFont(74, 800);
      const open = 74 * Math.min(1, 392 / width(first.text));
      const size = open + (Math.min(open, 34) - open) * move;
      const span = width(first.text) * size / 74 + 34 - 12 * move;
      const slam = reveal(first.at - .3, .3);
      const cx = 270 + (52 + span / 2 - 270) * move;
      const cy = y + 98 - 71 * move;
      at(cx, cy, -.02 * (1 - move), 1 + .1 * (1 - slam), .3 + .7 * slam);
      const bandH = size * (1.62 - .12 * move);
      wiped = cy + bandH / 2 + 5;
      tear(-span / 2, -bandH / 2, span, bandH, primary, 5, .5);
      label(first.text, 0, size * .01, span - 18, size, 800, "#fffaf0");
      ctx.restore();
    }
    y = zone;
    // The picture fills the page below the words set so far and gives way to the next ones.
    let pictureTop = opening;
    ctx.save();
    if (move < 1) {
      ctx.beginPath();
      ctx.rect(0, wiped, 540, 960);
      ctx.clip();
    }
    for (const [index, block] of blocks.entries()) {
      const k = leads && !index ? reveal(clears - .24, .34) : leads || block.at > .2 ? reveal(Math.max(block.at - .06, clears), .3) : 1;
      for (const parts of block.lines) {
        const h = lineHeight(parts) * squeeze;
        const gap = gapOf(parts) * squeeze;
        const spans = parts.map(part => { setFont(part.size * squeeze, 800); return width(part.text); });
        let x = 270 - (spans.reduce((a, b) => a + b, 0) + gap * (parts.length - 1)) / 2;
        const base = y + h * .5;
        if (k > 0) {
          at(270, base, 0, 1 + .09 * (1 - k), k);
          ctx.translate(-270, -base);
          parts.forEach((part, i) => {
            const size = part.size * squeeze;
            const middle = base + (Math.max(...parts.map(q => q.size)) * squeeze - size) * .3;
            if (part.value) mark(x - 9, middle + 4, spans[i] + 18, size * .96, clamp((now - Math.max(block.at + .2, block.said)) / .34));
            softly(part.value, block.said, () => label(part.text, x, middle, spans[i] + 4, size, 800, ink, true));
            x += spans[i] + gap;
          });
          ctx.restore();
          x = 270 - (spans.reduce((a, b) => a + b, 0) + gap * (parts.length - 1)) / 2;
          parts.forEach((part, i) => {
            const circle = part.value ? clamp((now - Math.max(block.at + .42, block.said + .22)) / .42) : 0;
            if (circle) {
              const size = part.size * squeeze;
              // The loop leans away from a neighbouring word, never through it.
              const left = i ? 13 : 20, right = i < parts.length - 1 ? 13 : 20;
              at(x + spans[i] / 2 + (right - left) / 2, base + 2, -.045);
              ctx.beginPath();
              ctx.ellipse(0, 0, spans[i] / 2 + (left + right) / 2, size * .64 + 3, 0, -1.36, -1.36 + (1 - (1 - circle) ** 2) * tau * 1.1);
              stroke(primary, 4.2);
              ctx.restore();
            }
            x += spans[i] + gap;
          });
        }
        y += h;
      }
      if (!leads && !valueOf(block.text)) {
        setFont(70, 800);
        pencil(120, y + 1, 300, clamp((now - .5) / .5));
      }
      const room = index || leads ? reveal(index ? Math.max(block.at - .06, clears) : clears - .38, index ? .36 : .45) : 1;
      pictureTop += (y + 16 - pictureTop) * room;
    }
    ctx.restore();

    // The clock belongs to a story about a time, not to one that mentions it in passing.
    const time = heads.map(item => ({ time: spokenClock(item.text), at: item.at })).find(item => item.time);
    const drawPicture = (top: number, h: number) => {
      box(50, top - 2, 440, h + 4, ink);
      if (time?.time) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(52, top, 436, h);
        ctx.clip();
        ctx.translate(52, top);
        paintPressClock(ctx, 436, h, time.time, pressPlace(story), now, now - time.at);
        ctx.restore();
      } else pressCut(top, h, story);
    };
    const listH = rest.length * rowH;
    // Without spoken times a caption may still run over the lower part, so the
    // reading matter goes above the picture there.
    const listTop = clock.spoken ? floor - listH : headEnd + 6;
    const listed = rest.length && clock.spoken ? reveal(rest[0].at - .3, .45) : 1;
    const pictureEnd = rest.length ? floor - 12 + (listTop - 14 - floor + 12) * listed : listTop - 14;
    const picture = clock.spoken ? [pictureTop, pictureEnd - pictureTop] : [listTop + listH + 12, floor - listTop - listH - 14];
    if (picture[1] > 60) drawPicture(picture[0], picture[1]);
    if (rest.length && listed > .9) line(53, listTop, 487, listTop, ink, 2);
    rest.forEach((item, i) => {
      const k = reveal(item.at, .34);
      const cy = listTop + (i + .5) * rowH;
      if (i && listed > .9) line(54, listTop + i * rowH, 486, listTop + i * rowH, "#44332380");
      if (!k) return;
      at(14 * (1 - k), cy, 0, 1, k);
      setFont(36, 700);
      const { lines: parts, size } = breakLines(item.text, 372, 36, rowH - 8);
      const step = size * 1.3;
      if (firstLook) label(String(i + 1).padStart(2, "0"), 76, 0, 43, 32, 800, primary);
      else if (/^\d/u.test(item.mark ?? "") && !ownMark(item.text)) label(item.mark!.padStart(2, "0"), 76, 0, 43, 32, 800, primary);
      else dot(76, 0, 6, primary);
      const value = valueOf(item.text)?.text ?? "";
      parts.forEach((s, j) => {
        const dy = (j - (parts.length - 1) / 2) * step;
        setFont(size, 700);
        const start = value ? s.indexOf(value) : -1;
        const said = amountComes(item.text, item.at, nextAt(item)), sweep = clamp((now - Math.max(item.at + .2, said)) / .36);
        if (start >= 0) mark(114 + width(s.slice(0, start)) - 4, dy + 2, width(value) + 9, size, sweep);
        else if (!value && j === parts.length - 1) pencil(114, dy + size * .56, width(s), sweep);
        if (start < 0 || firstLook || now >= said + .12 || width(s) > 374) return label(s, 114, dy, 374, size, 700, ink, true);
        label(s.slice(0, start), 114, dy, 374, size, 700, ink, true);
        const from = width(s.slice(0, start)), to = width(s.slice(0, start + value.length));
        softly(true, said, () => label(value, 114 + from, dy, 374, size, 700, ink, true));
        label(s.slice(start + value.length), 114 + to, dy, 374, size, 700, ink, true);
      });
      ctx.restore();
    });
    line(52, floor + 2, 487, floor + 2, ink, 3);
    ctx.restore();
  }

  // Every clue is photographed as the thing it names. The string reaches a print
  // when the narrator does.
  function caseFile() {
    const heading = clock.spoken ? authored.title?.trim() ?? "" : title;
    const clues = clock.spoken ? spokenRows.map(row => ({ text: row.text, at: clock.at[row.slot] }))
      : rows.map((text, i) => ({ text, at: .25 + i * Math.min(1.15, clock.total * .5 / Math.max(1, rows.length - 1)) }));
    const only = !clues.length && heading ? [{ text: heading, at: 0 }] : clues;
    at(270, 476 + 13 * (1 - smooth(.03, .49)), .013 - .018 * smooth(.04, .69), 1.02 - .024 * smooth(.03, .58) + .012 * smooth(.65, 1));
    ctx.translate(-270, -480);
    shadow(13, 8);
    shape("M16 98 H318 L345 54 Q351 45 364 45 H494 Q509 45 509 59 V902 H16Z", wash(380, 830, "#c79651", "#f0cb8c", "#bf8345"));
    shadow();
    box(24, 100, 478, 788, "#b28349");
    box(28, 94, 476, 789, "#fffef6");
    box(32, 96, 477, 790, wash(420, 866, paper, mix(backgroundColor, "#f7e9c3", .62)));
    for (let x = 46; x < 504; x += 23) for (let y = 109; y < 878; y += 23) dot(x, y, 1, "#75553138");
    if (!suppress) {
      for (let i = 0; i < 40; i++) box(357 + i * 3, 58, i % 3 ? 1 : 2.3, 25, ink);
      if (header) {
        at(137, 104, -.035);
        tear(-102, -22, 204, 44, ink, 4, .8);
        ctx.letterSpacing = "1.1px";
        label(header, 0, 0, 187, 20, 700, "#fffdf3");
        ctx.restore();
      }
    }
    let start = suppress ? 240 : 134;
    if (heading && clues.length) {
      setFont(58, 800);
      const { lines, size } = breakLines(heading, 436, 58, 128);
      const k = reveal(clock.spoken ? clock.at[0] - .3 : -.3, .3);
      const said = amountComes(heading, clock.at[0], clock.at[1] ?? clock.total), figure = now < said + .12 ? valueOf(heading)?.text : undefined;
      lines.forEach((text, i) => {
        at(270, start + 12 + (i + .5) * size * 1.3, 0, 1 + .07 * (1 - k), .25 + .75 * k);
        setFont(size, 800);
        const from = figure ? text.indexOf(figure) : -1;
        if (!figure || from < 0 || width(text) > 440) label(text, 0, 0, 440, size, 800);
        else {
          // The year after a date is said with it.
          const whole = figure + (/^\s*\d+/u.exec(text.slice(from + figure.length))?.[0] ?? "");
          const left = -width(text) / 2, before = text.slice(0, from), upTo = text.slice(0, from + whole.length);
          const x = left + width(before), after = left + width(upTo);
          label(before, left, 0, 440, size, 800, ink, true);
          label(text.slice(upTo.length), after, 0, 440, size, 800, ink, true);
          softly(true, said, () => label(whole, x, 0, 440, size, 800, ink, true));
        }
        ctx.restore();
      });
      start += lines.length * size * 1.3 + 22;
      line(51, start, 489, start, ink, 2.4);
    }
    const floor = clock.spoken ? 872 : 712;
    const count = Math.max(1, only.length);
    const unit = (floor - start) / count;
    const zoom = Math.min(count === 1 ? 1.75 : count === 2 ? 1.16 : 1.14, (unit - 8) / 187);
    const pins = only.map((clue, i) => {
      const dir = i % 2 ? 1 : -1;
      const x = count === 1 ? 270 : 270 + dir * (246 - 109 * zoom - 6);
      return { ...clue, dir, x, y: start + (i + .5) * unit - (count === 1 ? unit * .13 : 0) - 82 * zoom + 3 };
    });
    // A print shows what its clue names, or the number the script gives it. A clue with neither is a
    // sheet of words: a blank marker would show nothing. The first one may show what the title names.
    const subject = firstLook ? null : clueKind(heading);
    const prints = only.map((clue, i) => {
      const kind = clueKind(clue.text), place = firstLook ? i : Number(markOf(i, clue.text) || 0) - 1;
      return firstLook || kind || place >= 0 ? { kind, place } : !i && subject ? { kind: subject, place } : null;
    });
    // Until the first clue is said its print lies large under the glass, the rest of the
    // roll behind it. Then every print goes to its place, and develops when it is named.
    const wait = pins[0]?.at ?? 0;
    const opens = wait > .7;
    const dealt = opens ? reveal(wait - .32, .46) : 1;
    const face = (i: number, developed: number) => {
      const clue = pins[i];
      box(-101, -8, 202, 183, "#fffef9");
      shadow();
      ctx.save();
      ctx.translate(-91, 4);
      ctx.beginPath();
      ctx.rect(0, 0, 182, 132);
      ctx.clip();
      ctx.save();
      const push = 1.1 - .1 * reveal(opens && !i ? 0 : clue.at, 1.4);
      ctx.translate(91, 66);
      ctx.scale(push, push);
      ctx.translate(-91, -66);
      // What the title names lies under the glass, and becomes the first clue on its way to its place.
      const opening = !i && opens && subject && dealt < 1;
      if (opening) {
        paintClue(ctx, subject, -1, primaryColor, font, scale);
        ctx.globalAlpha *= clamp(dealt * 2 - .6);
      }
      if (developed > 0 && (!opening || dealt > .3)) paintClue(ctx, prints[i] ? prints[i].kind : "papers", prints[i]?.place ?? -1, primaryColor, font, scale);
      ctx.restore();
      if (developed < 1) {
        ctx.globalAlpha *= 1 - developed;
        box(0, 0, 182, 132, wash(150, 132, "#6a6051", "#40392f", "#2b2620"));
        const sheen = -70 + 40 * Math.sin(now * 1.3 + i * 2);
        ctx.beginPath();
        ctx.moveTo(sheen + 60, 0); ctx.lineTo(sheen + 112, 0); ctx.lineTo(sheen + 60, 132); ctx.lineTo(sheen + 8, 132);
        ctx.fillStyle = "#fff3d61f";
        ctx.fill();
      }
      ctx.restore();
      line(-65, 151, 65, 151, ink, 1.4);
      line(-42, 160, 42, 160, ink, 1.4);
    };
    // One pin holds each print at its corner next to the gutter, so the string can run
    // from pin to pin beside the pictures.
    const held: { x: number; y: number; rim: (v: number) => [number, number]; pinned: number }[] = [];
    for (let i = pins.length - 1; i >= 0; i--) {
      const { dir, x, y, text, at: said } = pins[i];
      const noteW = count === 1 ? 400 : 490 - 220 * zoom - 6;
      const noteH = count === 1 ? unit * .24 : Math.min(168, unit * .64);
      const note = reveal(said + .04, .3);
      const sheet = !prints[i] && count > 1;
      const sheetW = 424, sheetH = Math.min(150, unit * .72), sheetY = start + (i + .5) * unit;
      if (sheet) {
        // The empty sheet hangs in its place and is written on when its clue is said.
        const there = (opens ? dealt : 1) * (.55 + .45 * note);
        if (there) {
          at(270, sheetY, -dir * .012, 1, there);
          clueNote(text, sheetW, sheetH, said, pins[i + 1]?.at ?? clock.total, note);
          ctx.restore();
        }
      } else if (note) {
        at(count === 1 ? 270 : (dir < 0 ? 506 - noteW / 2 - 8 : 36 + noteW / 2 + 8) - dir * 16 * (1 - note), count === 1 ? floor - noteH * .6 : y + 84 * zoom, -dir * .026, 1, note);
        clueNote(text, noteW, noteH, said, pins[i + 1]?.at ?? clock.total);
        ctx.restore();
      }
      const big = count === 1 ? zoom : i ? 1.8 : 2.06;
      const size = big + (zoom - big) * dealt;
      const px = count === 1 ? x : 270 + (i ? (i % 2 ? 16 : -14) : 0) + (x - 270 - (i ? (i % 2 ? 16 : -14) : 0)) * dealt;
      const home = count === 1 ? y + 84 * zoom : start + (floor - start) * .5 + (i ? 6 : 0);
      const py = home + (y + 84 * zoom - home) * dealt;
      const tilt = dir * .052 + (count === 1 ? 0 : (i ? (i % 2 ? .13 : -.17) : .02) * (1 - dealt));
      const ready = i || !opens ? .3 * clamp((now - said + 1.1) / .8) + .7 * clamp((now - said + .3) / .36) : 1;
      const beat = Math.sin(Math.PI * clamp((now - said + .12) / .36));
      const place = (u: number, v: number): [number, number] => [
        px + size * (u * Math.cos(tilt) - v * Math.sin(tilt)), py + size * (u * Math.sin(tilt) + v * Math.cos(tilt)),
      ];
      const onPrint = { pin: place(-dir * 87, -85), rim: (v: number) => place(-dir * 97, v) };
      const pinned = i ? reveal(said - .02, .24) : reveal(-.3, .3);
      if (sheet) {
        const side = 270 - dir * (sheetW / 2 + 9), corner: [number, number] = [270 - dir * (sheetW / 2 - 16), sheetY - sheetH / 2 + 9];
        const rim = (v: number): [number, number] => [side, sheetY + v / 66 * sheetH / 2];
        // Before the first clue its sheet has a print in front of it: the case itself, under the glass.
        const lies = !i && opens ? dealt : 1, [x0, y0] = between(() => onPrint.pin, () => corner, lies)(0);
        held[i] = { x: x0, y: y0, rim: v => between(() => onPrint.rim(v), () => rim(v), lies)(0), pinned };
        if (i || !opens || dealt >= 1) continue;
      }
      at(px, py, tilt, size * (1 + .09 * beat), sheet ? 1 - dealt : 1);
      ctx.translate(0, -84);
      shadow(9, 6);
      face(i, ready);
      if (!i && opens) {
        const leave = reveal(wait - .32, .34);
        if (leave < 1) {
          const sweep = clamp(now / wait), path = sweep * sweep * (3 - 2 * sweep);
          const lx = -46 + 92 * path + 90 * leave, ly = 62 + 13 * Math.sin(now * 2.6) + 60 * leave;
          ctx.globalAlpha *= 1 - leave;
          // The handle, then what the glass enlarges, then its rim.
          ctx.save();
          ctx.translate(lx, ly);
          ctx.rotate(.72);
          shadow(9, 7);
          box(38, -6, 17, 12, "#8f8778");
          ctx.beginPath();
          ctx.roundRect(52, -9, 64, 18, 8);
          ctx.fillStyle = primary;
          ctx.fill();
          shadow();
          ctx.restore();
          ctx.save();
          ctx.beginPath();
          ctx.arc(lx, ly, 38, 0, tau);
          ctx.clip();
          ctx.translate(lx, ly);
          ctx.scale(1.55, 1.55);
          ctx.translate(-lx, -ly);
          face(0, 1);
          ctx.restore();
          dot(lx, ly, 38, gradient(ctx.createRadialGradient(lx - 12, ly - 14, 4, lx, ly, 38), ["#ffffff3d", "#ffffff0a", "#ffffff26"]));
          ctx.beginPath();
          ctx.arc(lx, ly, 39, 0, tau);
          stroke(ink, 7);
          ctx.beginPath();
          ctx.arc(lx, ly, 39.5, -2.7, -1.3);
          stroke("#fff8e4b0", 2);
        }
      }
      tape(dir * 66, 3, dir * .35, 72);
      ctx.restore();
      if (!sheet) held[i] = { x: onPrint.pin[0], y: onPrint.pin[1], rim: onPrint.rim, pinned };
    }
    // The string comes in from the edge of the desk, holds the first print and reaches
    // the next one when the narrator does. Its free end hangs beside the last picture.
    const lead = held[0];
    if (lead) {
      twine(bend([560, start - 34], [470, start + 6], [lead.x + 60, lead.y + 34], [lead.x, lead.y]), 1);
      held.forEach((from, i) => {
        const to = held[i + 1];
        // Down the white rim of the print: clear of the picture and of the words beside it.
        const [endX, endY] = from.rim(to ? 30 : 12);
        const hang = bend([from.x, from.y], from.rim(-50), from.rim(-12), [endX + 3 * Math.sin(now * 2.1 + i), endY]);
        // Around the large print on its right, below it and off the page on the left.
        const wrap = bend([from.x, from.y], [520, from.y + 90], [498, from.y + 330], [500, floor + 30], [360, floor - 40], [210, floor - 26], [14, floor - 96]);
        const free = !i && opens && dealt < 1 && count > 1 ? between(wrap, hang, dealt) : hang;
        if (!to) return twine(free, i ? from.pinned : 1, dealt > .6);
        const joined = reveal(pins[i + 1].at - .1, .42);
        const [turnX] = from.rim(88);
        const down = bend([from.x, from.y], from.rim(-50), from.rim(0), from.rim(66));
        const over = bend(from.rim(66), from.rim(88), [(turnX + to.x) / 2, to.y + 2], [to.x, to.y]);
        const link: Curve = t => t < .55 ? down(t / .55) : over((t - .55) / .45);
        twine(joined ? between(free, link, joined) : free, i ? from.pinned : 1, !joined && dealt > .6);
      });
    }
    held.forEach(({ x, y, pinned }) => pin(x, y, pinned));
    // The last clue gets the last word: the pencil rings it.
    const last = pins[pins.length - 1];
    if (last && prints[count - 1] && clock.spoken && count > 1 && clock.total - last.at > 1.35) {
      const hit = Math.min(last.at + .5, clock.total - 1.2);
      const cx = last.x, cy = last.y + 66 * zoom;
      const drawn = clamp((now - hit) / .38);
      if (drawn) {
        ctx.beginPath();
        for (let j = 0; j <= 80 * drawn; j++) {
          const a = -2.2 + j / 80 * tau * 1.16, grow = 1 + .05 * Math.sin(a * 2.3) + .07 * j / 80;
          ctx.lineTo(cx + Math.cos(a) * 92 * zoom * grow, cy + Math.sin(a) * 66 * zoom * grow);
        }
        stroke(primaryColor, 7);
      }
    }
    ctx.restore();
  }
  function clueNote(text: string, w: number, h: number, start: number, next: number, written = 1) {
    tear(-w / 2, -h / 2, w, h, "#fffdf2", 6, .53);
    if (!written) return;
    ctx.globalAlpha *= written;
    // "เบาะแสที่ 2" stands over its clue; the mark belongs to the clue.
    const place = !firstLook && ownMark(text) ? /^\D*\d+[.)]?(?=\s)/u.exec(text)?.[0] ?? "" : "", clue = text.slice(place.length).trim();
    if (place && clue && !/^\d/u.test(place)) {
      const size = Math.min(30, h * .24);
      label(place, 0, -h / 2 + size * .95, w - 40, size, 700, "#5b5142");
      ctx.translate(0, size * .62);
      h -= size * 1.24;
      text = clue;
    }
    let lines = typeset(text, w - 34, Math.min(54, h * .42), h - 18);
    if (lines.length > 2 && Math.min(...lines.flat().map(part => part.size)) < 30) {
      const set = breakLines(text, w - 30, 40, h - 14);
      const value = valueOf(text)?.text;
      lines = set.lines.map(line => [{ text: line, size: set.size, value: Boolean(value && line.includes(value)) }]);
    }
    const total = lines.reduce((sum, l) => sum + lineHeight(l), 0);
    const k = Math.min(1, (h - 16) / total);
    let y = -total * k / 2;
    // Without a figure the last line is marked. A word or two left over at the end is not the point.
    const long = lines.map(l => l.reduce((sum, part) => { setFont(part.size, 800); return sum + width(part.text); }, 0));
    const point = !firstLook && long[long.length - 1] < Math.max(...long) * .6 ? long.indexOf(Math.max(...long)) : lines.length - 1;
    const comes = amountComes(text, start, next), struck = Math.max(start + .22, comes);
    lines.forEach((parts, i) => {
      const height = lineHeight(parts) * k;
      const gap = gapOf(parts) * k * .7;
      const spans = parts.map(part => { setFont(part.size * k, 800); return width(part.text); });
      const total = spans.reduce((a, b) => a + b, 0) + gap * (parts.length - 1);
      let x = -total / 2;
      const focus = lines.some(l => l.some(part => part.value)) ? parts.some(part => part.value) : i === point || !firstLook && /^(?:ห้าม|อย่า|ไม่|หยุด|เลิก)/u.test(text);
      if (focus) mark(x - 7, y + height / 2 + 4, total + 14, height * .72, clamp((now - struck) / .32));
      parts.forEach((part, j) => {
        // The year after a date comes with it.
        softly(part.value || /^\d/u.test(part.text), comes, () => label(part.text, x, y + height / 2, spans[j] + 3, part.size * k, 800, ink, true));
        x += spans[j] + gap;
      });
      y += height;
    });
  }

  function quoteScene() {
    const props = config.props ?? config;
    const white = "#fff9e9";
    const dark = mix(backgroundColor, "#0a0813", lightness(backgroundColor) > 110 ? .83 : .51);
    const gold = mix(primaryColor, "#ffce84", .36);
    const tint = lightness(accentColor) > 235 ? mix(gold, "#ffef8a", .54) : accent;
    const stampInk = mix(primaryColor, "#9e111e", .78);
    const rand = randomSequence(1328);
    const glow = (x: number, y: number, r: number, color: string, alpha: string) =>
      dot(x, y, r, gradient(ctx.createRadialGradient(x, y, 0, x, y, r), [color + alpha, color + "00"]));

    box(0, 0, 540, 960, wash(240, 960, dark, mix(dark, "#35241e", .38), dark));
    for (let i = 0; i < 19; i++) {
      const x = i * 21 - 6 * p;
      box(x, 0, 15, 960, gradient(ctx.createLinearGradient(x, 0, x + 15, 0), ["#c9914910", "#05030617"]));
    }
    glow(25, 463, 415, gold, "51");
    glow(520, 530, 367, backgroundColor, "90");
    for (let i = 0; i < 42; i++) {
      const x = rand() * 580 - 20 + 8 * Math.sin(i + p * 3);
      const y = rand() * 950 + 13 * Math.cos(i + p * 3);
      const r = rand() * 34 + 6;
      dot(x, y, r, gradient(ctx.createRadialGradient(x, y, 0, x, y, r), [gold + "0c", gold + "14", gold + "00"]));
    }

    // Brushed metal broadcast microphone, its yoke and a woven grille.
    if (script) at(424 + p * 10, 150 + 8 * p, -.5 + .03 * p, 1.02, suppress ? .42 : 1);
    else at(435 + p * 8, 106 + 8 * p, -.56 + .025 * p, .88, suppress ? .17 : .8);
    const metal = (colors: string[]) => gradient(ctx.createLinearGradient(-89, 0, 89, 0), colors);
    const brass = metal(["#61341c", gold, "#a27041", "#38221a", "#e2b575", "#613a25"]);
    const steel = metal(["#806653", "#383337", "#191921", "#0c0c15", "#342722"]);
    line(0, 183, 0, 420, "#040306", 30);
    ctx.beginPath();
    ctx.moveTo(-108, 35);
    ctx.lineTo(-108, 128);
    ctx.quadraticCurveTo(-108, 177, -56, 177);
    ctx.lineTo(56, 177);
    ctx.quadraticCurveTo(108, 177, 108, 128);
    ctx.lineTo(108, 35);
    stroke("#080712", 19);
    stroke("#755237", 2);
    for (const x of [-108, 108]) {
      box(x - 11, 23, 22, 46, brass);
      line(x - 6, 25, x - 6, 66, "#ffdeab78", 3);
    }
    ctx.beginPath();
    ctx.roundRect(-84, -171, 168, 313, 75);
    ctx.fillStyle = steel;
    ctx.fill();
    stroke("#c2986880", 3);
    ctx.clip();
    box(-84, -171, 168, 173, metal(["#ac7041", "#705239", "#30282a", "#111118", "#050509", "#734623"]));
    ctx.beginPath();
    for (let j = 0; j < 40; j++) for (let i = -19; i <= 19; i++) {
      const u = (i + (j % 2) * .5) / 13;
      const x = Math.sin(u) * 84;
      const y = j * 4.5 - 170 + 3 * Math.cos(u);
      ctx.moveTo(x + 2, y);
      ctx.ellipse(x, y, 2.5 * Math.cos(u), 1.7, 0, 0, tau);
    }
    ctx.fillStyle = "#07070ce0";
    ctx.fill();
    for (let j = 0; j < 6; j++) {
      const y = j * 25 - 147;
      box(-84, y, 168, 11, steel);
      box(-84, y, 168, 1.2, brass);
    }
    box(-8, -172, 16, 174, steel);
    box(-2, -172, 4, 174, brass);
    box(-84, 0, 168, 11, brass);
    dot(0, 57, 28, brass);
    dot(0, 57, 26, "#111016");
    for (let i = -4; i <= 4; i++) {
      const h = [13, 7, 10, 6, 3][Math.abs(i)];
      line(i * 4, 57 - h, i * 4, 57 + h, gold, 2.4);
    }
    for (let i = 0; i < 6; i++) box(-84, 97 + i * 6, 168, 2, i ? "#080810" : brass);
    glow(-62, -130, 127, gold, "3f");
    ctx.restore();
    box(0, 0, 540, 960, wash(0, 960, "#07071650", "#12102022", "#06040c44"));

    if (script) return quoteCard(gold, tint, white, stampInk, rand);

    // Use the full narrated phrase, including any tail omitted by the planner's
    // shorter title. A supplied badge may be stamped only once.
    const parts = [title, ...rows].filter(Boolean);
    const subtitle = props.subtitle?.trim();
    if (subtitle && props.title && subtitle.startsWith(props.title) && !parts.join(" ").includes(subtitle)) {
      const extras = parts.filter(s => !subtitle.includes(s));
      parts.splice(0, parts.length, subtitle, ...extras);
    }
    if (props.title && subtitle === parts[0] && subtitle.startsWith(props.title + " ")) {
      parts.splice(0, 1, props.title, subtitle.slice(props.title.length).trim());
    }
    const stamp = badge && !parts.some(s => s.includes(badge)) ? badge : "";
    const runningHead = header !== "EDITORIAL VERDICT" && !suppress && !parts.some(s => s.includes(header)) ? header : "";
    setFont(50, 700);
    const lines = parts.flatMap(s => width(s) > 575 ? split(s) : [s])
      .flatMap(s => width(s) > 760 ? split(s) : [s]);
    const sheetHeight = Math.min(suppress ? 414 : 490, Math.max(322, lines.length * 69 + 140) + (runningHead ? 32 : 0));
    const half = sheetHeight / 2;
    const cy = (suppress ? 508 : 439) + 24 * (1 - land(0, .14));
    const impact = smooth(.45, .56);
    const jolt = Math.sin(impact * Math.PI);
    const center = Math.max(cy, half + (suppress ? 266 : 155));
    const waveY = Math.min(834, Math.max(748, center + half + 113));
    for (let i = 0; i < 94; i++) {
      const x = 60 + i * 4.5;
      const envelope = Math.sin(Math.PI * i / 93);
      const h = 2 + envelope * (4 + 21 * rand()) * (.63 + .37 * Math.cos(i * .21 + p * 8)) + 6 * rand();
      line(x, waveY - h, x, waveY + h, i / 94 < .12 + .78 * p ? gold : white + "7c", 2.7);
    }
    at(270, center + jolt * 3, -.052 + .03 * p, .969 + .031 * land(0, .16) - .008 * jolt);
    tear(-224, -half, 448, sheetHeight, wash(136, 168, "#fffdf6", mix(backgroundColor, "#fff9ed", .96)), 6, 2.1);
    for (let y = -half + 15; y < half - 5; y += 17) line(-221, y, 221, y, "#895f3521", .7);
    tape(0, -half, -.052, 105);
    at(-199, -half + 24, 0, lines.length > 2 ? .73 : .96);
    for (let i = 0; i < 2; i++) {
      shape("M20 0 Q0 6 0 23 A10 10 0 1 0 10 13 Q12 6 22 3Z", mix(gold, "#885b3b", .32));
      ctx.translate(25, 0);
    }
    ctx.restore();
    if (runningHead) label(runningHead, 0, -half + 39, 282, 19, 600, primary);
    const step = Math.min(83, (sheetHeight - (runningHead ? 145 : 117)) / Math.max(1, lines.length));
    lines.forEach((s, i) => {
      const y = (runningHead ? 7 : lines.length > 2 ? 0 : -11) + step * (i - (lines.length - 1) / 2);
      const max = Math.min(step * .75, i ? 46 : 61);
      const size = fit(s, 387, max, 700);
      const span = Math.min(410, width(s) * size / max + 34);
      const k = smooth(0, .25);
      if (!i) {
        at(-span / 2, y + 3, -.012);
        box(0, -size * .6, span * k, size * 1.2, tint);
        box(1, size * .6, span * k, 2, gold + "a3");
        ctx.restore();
      }
      const enter = i ? land(.09 + .18 * i / lines.length, .22 + .18 * i / lines.length) : 1;
      at(0, y + 7 * (1 - enter), 0, 1, enter);
      label(s, 0, 0, 388, size, 700);
      ctx.restore();
    });
    if (impact) {
      // With no supplied stamp wording, strike a microphone insignia.
      const w = stamp ? 262 : 179;
      at(stamp ? 47 : 83, half - 5, -.134, 1 + .36 * (1 - impact), impact);
      shadow(5, 4);
      box(-w / 2, -34, w, 68, white);
      shadow();
      for (const inset of [0, 6]) {
        ctx.beginPath();
        ctx.roundRect(-w / 2 + inset, -34 + inset, w - 2 * inset, 68 - 2 * inset, 8 - inset);
        stroke(stampInk, inset ? 1.3 : 3.4);
      }
      if (stamp) label(stamp, 0, 0, w - 29, 31, 700, stampInk);
      else {
        ctx.beginPath();
        ctx.roundRect(-7, -19, 14, 24, 7);
        ctx.fillStyle = stampInk;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(0, -2, 12, 0, Math.PI);
        stroke(stampInk, 3);
        line(0, 11, 0, 17, stampInk, 3);
        line(-7, 17, 7, 17, stampInk, 3);
        for (const side of [-1, 1]) for (let j = 0; j < 12; j++) {
          const h = 2 + rand() * 10;
          line(side * (23 + j * 4.5), -h, side * (23 + j * 4.5), h, stampInk, 2.7);
        }
      }
      ctx.restore();
    }
    ctx.restore();
  }

  // The narrator's own words, pressed onto the sheet as they are spoken.
  function quoteCard(gold: string, tint: string, white: string, stampInk: string, rand: () => number) {
    const phrases = clock.spoken
      ? [...(authored.title?.trim() ? [{ text: authored.title.trim(), at: clock.at[0] }] : []), ...spokenRows.map(row => ({ text: row.text, at: clock.at[row.slot] }))]
      : [title, ...rows].filter(Boolean).map((text, i, all) => ({ text, at: i * Math.min(clock.total * .5, 1.2 * (all.length - 1)) / Math.max(1, all.length - 1) }));
    if (!phrases.length) return;
    const cy = clock.spoken ? 500 : 436;
    const room = clock.spoken ? 360 : 264;
    const sets = phrases.map((phrase, i) => ({ ...phrase, ...breakLines(phrase.text, 398, i ? 58 : 72, room * (i ? .8 : 1) / Math.max(1, phrases.length * .82)) }));
    const gap = 20;
    const total = sets.reduce((sum, set) => sum + set.lines.length * set.size * 1.32, 0) + gap * (sets.length - 1);
    const squeeze = Math.min(1, room / total);
    const sheetH = Math.max(270, total * squeeze + 158);
    const half = sheetH / 2;
    const last = sets[sets.length - 1].at;
    const stampAt = Math.min(clock.total - 1.25, last + .75);
    const impact = clamp((now - stampAt) / .2);
    const jolt = Math.sin(impact * Math.PI);

    const waveY = clock.spoken ? Math.min(850, cy + half + 92) : 708;
    const played = clamp(now / Math.max(.1, clock.total - .4));
    for (let i = 0; i < 94; i++) {
      const x = 60 + i * 4.5;
      const envelope = Math.sin(Math.PI * i / 93) ** .7;
      const live = Math.exp(-(((i / 94 - played) * 13) ** 2)) * (.6 + .4 * Math.sin(now * 17 + i * 1.7));
      const h = 3 + envelope * (5 + 19 * rand()) * (.7 + .3 * Math.cos(i * .21 + now * 1.6)) + 5 * rand() + live * 17;
      line(x, waveY - h, x, waveY + h, i / 94 < played ? gold : white + "70", 2.8);
    }
    dot(60 + played * 418, waveY, 13, gold + "38");
    dot(60 + played * 418, waveY, 6, white);

    const land = 1 - (1 - clamp((now + .12) / .42)) ** 3;
    at(270, cy + 26 * (1 - land) + jolt * 3, -.04 + .016 * p, .95 + .05 * land - .008 * jolt);
    at(9, 13, .022);
    tear(-229, -half, 458, sheetH, mix(paper, gold, .34), 6, 1.4);
    ctx.restore();
    tear(-232, -half, 464, sheetH, wash(136, 168, "#fffdf6", mix(backgroundColor, "#fff9ed", .96)), 6, 2.1);
    for (let y = -half + 15; y < half - 5; y += 17) line(-229, y, 229, y, "#895f3521", .7);
    tape(0, -half, -.052, 118);
    at(-206, -half + 22, 0, 1.32);
    for (let i = 0; i < 2; i++) {
      shape("M20 0 Q0 6 0 23 A10 10 0 1 0 10 13 Q12 6 22 3Z", mix(gold, "#885b3b", .32));
      ctx.translate(25, 0);
    }
    ctx.restore();
    let y = -total * squeeze / 2 + (sets.length > 1 ? 2 : -2);
    sets.forEach((set, i) => {
      const k = i || set.at > .2 ? reveal(set.at, .36) : 1;
      const step = set.size * 1.32 * squeeze;
      const size = set.size * squeeze;
      set.lines.forEach((text, j) => {
        const base = y + (j + .5) * step;
        setFont(size, 800);
        const span = width(text);
        const sweep = clamp((now - set.at - .12 - j * .26) / .36);
        if (k > 0) {
          if (!i && (set.lines.length < 3 || j === set.lines.length - 1)) {
            at(-span / 2 - 15, base + 3, -.012, 1, k);
            box(0, -size * .6, (span + 30) * sweep, size * 1.2, tint);
            box(1, size * .6, (span + 30) * sweep, 2, gold + "a3");
            ctx.restore();
          } else if (i && j === set.lines.length - 1) pencil(-span / 2, base + size * .6, span, sweep);
          at(0, base + 9 * (1 - k), 0, 1 + .05 * (1 - k), k);
          label(text, 0, 0, span + 4, size, 800);
          ctx.restore();
        }
      });
      y += set.lines.length * step + gap * squeeze;
    });
    if (impact) {
      at(126, half - 4, -.12, 1 + .4 * (1 - impact), impact);
      shadow(5, 4);
      box(-84, -31, 168, 62, white);
      shadow();
      for (const inset of [0, 6]) {
        ctx.beginPath();
        ctx.roundRect(-84 + inset, -31 + inset, 168 - 2 * inset, 62 - 2 * inset, 8 - inset);
        stroke(stampInk, inset ? 1.3 : 3.4);
      }
      ctx.beginPath();
      ctx.roundRect(-7, -18, 14, 23, 7);
      ctx.fillStyle = stampInk;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, -2, 12, 0, Math.PI);
      stroke(stampInk, 3);
      line(0, 10, 0, 16, stampInk, 3);
      line(-7, 16, 7, 16, stampInk, 3);
      for (const side of [-1, 1]) for (let j = 0; j < 11; j++) {
        const h = 2 + rand() * 10;
        line(side * (23 + j * 4.6), -h, side * (23 + j * 4.6), h, stampInk, 2.7);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.textBaseline = "alphabetic";
  if (config.templateId === "paper.quote-stamp") quoteScene();
  else {
    desk();
    if (dossier) (script ? caseFile : folder)();
    else (script ? pressCard : newspaper)();
  }
  paperGrain(ctx);
  ctx.restore();
}

export function paintStudyQuote(ctx: Surface, config: MotionTemplateConfig, p: number, suppress: boolean, durationMs?: number): void {
  paintStudyPaper(ctx, config, p, suppress, durationMs);
}
