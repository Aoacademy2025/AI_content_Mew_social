import { mixFrameColor as blend } from "../lib/motion-frames";
import { pairResult, readPaintMix, type PaintMix } from "../lib/paint-mix";

type Context = CanvasRenderingContext2D;
const { PI, sin, cos, min, max } = Math;
const TAU = PI * 2;
const sat = (v: number) => min(1, max(0, v));
const ease = (v: number) => { const t = sat(v); return t * t * (3 - 2 * t); };
const pop = (v: number) => { const t = sat(v); return t ? 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2 : 0; };

type Look = { paper: string; ink: string; primary: string; accent: string };
/** `roof`: a title stands right above the board, so the brush leans over instead of reaching into it. */
type Stage = { x: number; y: number; scale: number; sum: number | null; roof?: boolean };

/** What the picture shows: the paints that are named, or two of the clip's own when none is. */
function plan(text: string, before: readonly string[], after: readonly string[], look: Look) {
  const mix = readPaintMix(text, before, after);
  if (mix.parts.length || mix.result) return { ...mix, named: true };
  const parts = [look.primary, look.accent].map((hex, i) => ({ hue: "red" as const, hex, at: .1 + i * .3 }));
  const going = before.length > 0;
  // Red and yellow are the house pair of this look. Any other palette stays marbled.
  const warm = (hex: string, low: number, high: number) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    return r > 150 && b < 120 && g >= low && g < high;
  };
  const orange = warm(look.primary, 0, 110) && warm(look.accent, 150, 255) && pairResult("red", "yellow");
  const open = !going && after.length > 0;
  const result = orange && !open ? { hue: orange, hex: blend(look.primary, look.accent, .5), at: 1 } : null;
  return { parts, result, open: open && !!orange, held: going ? 2 : 0, settled: false, named: !!orange } satisfies PaintMix & { named: boolean };
}

/**
 * A palette seen from above. The brush takes each paint when it is said, carries it to the
 * middle and stirs; the mixture keeps its marbling until the words name the new colour.
 * Returns the point the guide follows.
 */
export function paintPaintMix(
  ctx: Context, text: string, before: readonly string[], after: readonly string[],
  p: number, seconds: number, look: Look, stage: Stage, reveal?: (at: number) => number,
): { x: number; y: number } {
  const { paper, ink } = look;
  const { parts, result, open, held, settled, named } = plan(text, before, after, look);
  const now = p * seconds;
  // Speech fills the picture except for the held last second.
  const said = (at: number) => reveal?.(at) ?? .15 + at * max(.6, seconds - 1.3);
  const takes = parts.map((part, i) => i < held ? -9 : max(said(part.at), .45 + (i - held) * .95));
  const last = max(0, ...takes.map(t => t + .7));
  const turn = result && !settled
    ? min(seconds - 1.2, max(result.at < 1 ? said(result.at) - .1 : 0, last + (result.at < 1 ? .1 : .7)))
    : Infinity;
  const mixed = settled ? 1 : result ? ease((now - turn) / .9) : 0;
  const amount = takes.map(t => ease((now - t - .32) / .4));
  const wet = max(0, ...amount);

  const oval = (color: string, x: number, y: number, rx: number, ry = rx, tilt = 0) => {
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, tilt, 0, TAU); ctx.fillStyle = color; ctx.fill();
  };
  const stroke = (color: string, width: number) => { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); };
  /** A soft closed outline, a little different for every seed. */
  const dab = (x: number, y: number, rx: number, ry: number, seed: number, wobble = .07) => {
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const a = i / 40 * TAU, r = 1 + wobble * (sin(3 * a + seed) + .6 * sin(5 * a + seed * 2.3));
      ctx[i ? "lineTo" : "moveTo"](x + rx * r * cos(a), y + ry * r * sin(a));
    }
    ctx.closePath();
  };
  const paint = (color: string, x: number, y: number, rx: number, ry: number, seed: number) => {
    dab(x + 2, y + 5, rx, ry, seed); ctx.fillStyle = ink + "30"; ctx.fill();
    dab(x, y, rx, ry, seed); ctx.fillStyle = color; ctx.fill(); stroke(ink, 4);
    ctx.save(); dab(x, y, rx, ry, seed); ctx.clip();
    dab(x + rx * .16, y + ry * .42, rx * .95, ry * .8, seed + 1); ctx.fillStyle = blend(color, "#000000", .12) + "70"; ctx.fill();
    ctx.restore();
    ctx.beginPath(); ctx.ellipse(x - rx * .3, y - ry * .42, rx * .34, ry * .15, -.35, 0, TAU); ctx.fillStyle = "#FFFFFFC8"; ctx.fill();
  };

  ctx.save();
  ctx.translate(stage.x, stage.y);
  ctx.scale(stage.scale, stage.scale);
  // Board, with a thumb hole and a lip that catches the light.
  const board = () => {
    ctx.beginPath(); ctx.moveTo(-186, 22);
    ctx.bezierCurveTo(-200, -78, -112, -150, 12, -150);
    ctx.bezierCurveTo(128, -150, 202, -86, 200, 4);
    ctx.bezierCurveTo(198, 92, 116, 150, 8, 148);
    ctx.bezierCurveTo(-42, 147, -40, 112, -74, 104);
    ctx.bezierCurveTo(-122, 94, -176, 98, -186, 22); ctx.closePath();
  };
  const wood = blend(paper, "#EDB872", .5), edge = blend(wood, "#7A4A20", .42);
  ctx.save(); ctx.translate(7, 15); board(); ctx.fillStyle = ink; ctx.fill(); stroke(ink, 6); ctx.restore();
  board(); ctx.fillStyle = wood; ctx.fill(); stroke(ink, 6);
  ctx.save(); board(); ctx.clip();
  for (let i = 0; i < 9; i++) {
    ctx.beginPath(); ctx.moveTo(-210, -140 + i * 36);
    ctx.bezierCurveTo(-90, -170 + i * 36 + 14 * sin(i * 2), 60, -112 + i * 36 - 10 * sin(i), 220, -148 + i * 36);
    stroke(edge + "38", 3);
  }
  ctx.save(); ctx.translate(-5, -7); board(); stroke(blend(wood, "#FFFFFF", .55), 6); ctx.restore();
  ctx.restore();
  ctx.beginPath(); ctx.ellipse(-122, 42, 25, 19, -.3, 0, TAU); ctx.fillStyle = edge; ctx.fill(); stroke(ink, 5);
  ctx.beginPath(); ctx.ellipse(-119, 46, 20, 14, -.3, 0, TAU); ctx.fillStyle = paper; ctx.fill();

  const spots = [[-92, -62], [10, -102], [112, -66], [146, 22]];
  const spot = (i: number) => parts.length < 3 ? [[-74, -76], [62, -98]][i] : spots[i];
  parts.forEach((part, i) => {
    const [x, y] = spot(i), touch = sat(1 - Math.abs(now - takes[i]) / .22);
    paint(part.hex, x, y, 39 + 4 * touch, 28 - 5 * touch, i * 1.7 + .4);
  });

  // The well: each paint enters as its own arm of the swirl and turns with the brush.
  const well = { x: 42, y: 34, rx: 92, ry: 62 };
  const spin = 2.6 * max(0, now - (held ? 0 : takes.length ? takes[0] + .7 : 0)) + (held ? 5 : 0);
  if (wet > 0) {
    const grow = .5 + .5 * ease(amount.reduce((sum, v) => sum + v, 0) / max(1, min(2, parts.length)));
    const rx = well.rx * grow, ry = well.ry * grow;
    dab(well.x + 2, well.y + 5, rx, ry, .9); ctx.fillStyle = ink + "30"; ctx.fill();
    ctx.save();
    dab(well.x, well.y, rx, ry, .9); ctx.clip();
    const tone = (i: number) => mixed && result ? blend(parts[i].hex, result.hex, mixed) : parts[i].hex;
    const first = amount.findIndex(v => v > 0);
    ctx.fillStyle = tone(max(0, first)); ctx.fillRect(well.x - 130, well.y - 90, 260, 180);
    ctx.translate(well.x, well.y); ctx.scale(1, ry / rx);
    const arms = parts.length * 2;
    for (let arm = 0; arm < arms; arm++) {
      const i = arm % parts.length;
      if (!amount[i]) continue;
      const wound = min(4.4, spin * .5);
      ctx.beginPath();
      for (let j = 0; j <= 36; j++) {
        const r = rx * 1.2 * j / 36, a = arm * TAU / arms + spin * .55 - wound * (1 - j / 36) ** 1.3 * 2.1;
        ctx[j ? "lineTo" : "moveTo"](r * cos(a), r * sin(a));
      }
      stroke(tone(i), rx * (2.2 / arms) * amount[i]);
    }
    if (mixed && result) {
      ctx.globalAlpha *= .25 + .75 * ease((mixed - .45) / .55); ctx.fillStyle = result.hex; ctx.fillRect(-140, -140, 280, 280); ctx.globalAlpha = 1;
      for (let i = 0; i < 2; i++) {
        ctx.beginPath(); ctx.arc(0, 0, rx * (.34 + i * .3), spin * .55 + i * 2, spin * .55 + i * 2 + 2.5);
        stroke(blend(result.hex, i ? "#000000" : "#FFFFFF", .16) + "B0", 7);
      }
    }
    ctx.restore();
    dab(well.x, well.y, rx, ry, .9); stroke(ink, 4.5);
    oval("#FFFFFFB8", well.x - rx * .42, well.y - ry * .58, rx * .2, ry * .09, -.3);
    const cheer = turn === Infinity ? 0 : sat((now - turn - .5) / .5);
    if (cheer > 0 && cheer < 1) for (let i = 0; i < 12; i++) {
      const a = i * TAU / 12, r = 1.14 + .22 * ease(cheer);
      ctx.beginPath(); ctx.moveTo(well.x + rx * r * cos(a), well.y + ry * r * 1.05 * sin(a));
      ctx.lineTo(well.x + rx * (r + .16 * (1 - cheer)) * cos(a), well.y + ry * (r + .2 * (1 - cheer)) * 1.05 * sin(a)); stroke(ink, 5);
    }
  }

  // Brush: rests over the next paint, dips, carries it over, stirs on.
  const angle = now * 5.2, reach = ease(wet * 1.4) * (mixed >= 1 ? .55 : 1);
  let x = well.x + 38 * cos(angle) * reach, y = well.y + 22 * sin(angle) * reach, lift = wet ? 0 : 20;
  let load = mixed && result ? blend(parts[parts.length - 1]?.hex ?? result.hex, result.hex, mixed) : "";
  takes.forEach((t, i) => {
    if (i < held) { load ||= parts[i].hex; return; }
    const from = i ? ease((now - t + .42) / .36) : 1, back = ease((now - t - .12) / .36), at = from * (1 - back);
    const [sx, sy] = spot(i);
    x += (sx - x) * at; y += (sy - y) * at;
    lift = lift * (1 - at) + at * 30 * (1 - ease((now - t + .24) / .22)) + 26 * sin(PI * back) + (i ? 22 * sin(PI * from) : 0);
    if (now > t && !mixed) load = parts[i].hex;
  });
  oval(ink + "2E", x + 6, y + 6, 16 + lift * .2, 7);
  if (stage.roof) lift *= .6;
  const handle = stage.roof ? 168 : 196;
  const lean = stage.roof ? max(.6, Math.acos(sat((198 + y - lift) / (handle + 10)))) : .6;
  ctx.save();
  ctx.translate(x, y - lift); ctx.rotate(lean + .05 * sin(angle) * reach);
  const bar = (color: string, y0: number, y1: number, w0: number, w1: number) => {
    ctx.beginPath(); ctx.moveTo(-w0, y0); ctx.lineTo(w0, y0); ctx.lineTo(w1, y1); ctx.lineTo(-w1, y1); ctx.closePath();
    ctx.fillStyle = color; ctx.fill(); stroke(ink, 4.5);
  };
  bar(look.primary, -62, -handle, 9, 5);
  ctx.beginPath(); ctx.moveTo(-3, -72); ctx.lineTo(-2, 10 - handle); stroke("#FFFFFF80", 3.5);
  oval(ink, 0, -handle - 2, 7, 8);
  bar("#DCE1EA", -34, -64, 11, 9.5);
  ctx.beginPath(); ctx.moveTo(-10, -44); ctx.lineTo(10, -44); ctx.moveTo(-10, -53); ctx.lineTo(10, -53); stroke(ink, 2.5);
  const hair = () => { ctx.beginPath(); ctx.moveTo(-11, -34); ctx.bezierCurveTo(-19, -14, -9, -4, 0, 6); ctx.bezierCurveTo(9, -4, 19, -14, 11, -34); ctx.closePath(); };
  hair(); ctx.fillStyle = blend(paper, "#C8935A", .55); ctx.fill();
  if (load) { ctx.save(); hair(); ctx.clip(); ctx.fillStyle = load; ctx.fillRect(-20, -21, 40, 30); ctx.restore(); }
  hair(); stroke(ink, 4.5);
  ctx.restore();
  ctx.restore();

  // The sum in paint: what goes in, and an open ring until the new colour is known.
  if (named && stage.sum !== null && parts.length > 1) {
    const slot = !!result || open, count = parts.length + (slot ? 1 : 0), gap = min(108, 420 / count);
    const left = 270 - gap * (count - 1) / 2, size = min(30, gap * .3);
    const arrive = parts.map((_, i) => i < held ? 1 : pop((now - takes[i] - .1) / .34));
    // Every place in the sum waits as an open ring, so the first paint is never a lone blob.
    const laid = held ? 1 : sat(now / .3);
    const ring = (x: number, alpha: number) => {
      if (alpha <= 0) return;
      ctx.save(); ctx.globalAlpha *= alpha; ctx.setLineDash([9, 8]); ctx.lineDashOffset = -now * 14;
      ctx.beginPath(); ctx.arc(x, stage.sum!, size, 0, TAU); stroke(ink, 4); ctx.restore();
    };
    for (let i = 0; i < count; i++) {
      const cx = left + i * gap;
      if (i < parts.length) {
        ring(cx, laid * (1 - sat(arrive[i] * 1.6)));
        if (arrive[i] > 0) { ctx.save(); ctx.translate(cx, stage.sum); ctx.scale(arrive[i], arrive[i]); paint(parts[i].hex, 0, 0, size, size * .9, i * 1.7 + .4); ctx.restore(); }
      } else {
        const known = settled ? 1 : pop((now - turn - .45) / .4);
        ring(cx, laid * (1 - sat(known)));
        if (known > 0 && result) { ctx.save(); ctx.translate(cx, stage.sum); ctx.scale(known * 1.18, known * 1.18); paint(result.hex, 0, 0, size, size * .9, 2.2); ctx.restore(); }
      }
      if (i) {
        const mx = cx - gap / 2, equals = i === parts.length, shown = laid;
        if (shown > 0) {
          ctx.save(); ctx.globalAlpha *= shown; ctx.beginPath();
          if (equals) { ctx.moveTo(mx - 10, stage.sum - 6); ctx.lineTo(mx + 10, stage.sum - 6); ctx.moveTo(mx - 10, stage.sum + 6); ctx.lineTo(mx + 10, stage.sum + 6); }
          else { ctx.moveTo(mx - 10, stage.sum); ctx.lineTo(mx + 10, stage.sum); ctx.moveTo(mx, stage.sum - 10); ctx.lineTo(mx, stage.sum + 10); }
          stroke(ink, 5.5); ctx.restore();
        }
      }
    }
  }
  return { x: stage.x + x * stage.scale, y: stage.y + (y - lift) * stage.scale };
}
