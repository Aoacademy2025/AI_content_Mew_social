import { mixFrameColor as blend } from "../lib/motion-frames";
import { pairResult, readPaintMix, type Paint, type PaintMix } from "../lib/paint-mix";

type Context = CanvasRenderingContext2D;
const { PI, sin, cos, min, max } = Math;
const TAU = PI * 2;
const sat = (v: number) => min(1, max(0, v));
const ease = (v: number) => { const t = sat(v); return t * t * (3 - 2 * t); };
const pop = (v: number) => { const t = sat(v); return t ? 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2 : 0; };

type Look = { paper: string; ink: string; primary: string; accent: string };
/** `roof`, 0 to 1: a title stands right above the board, so the brush leans over instead of reaching into it. */
type Stage = { x: number; y: number; scale: number; sum: number | null; roof?: number; sumNew?: boolean };
/** One picture of a session at the palette. `before` and `after` are the pictures around it. */
type Step = { text: string; before: readonly string[]; after: readonly string[]; seconds: number };

/** What the picture shows: the paints that are named, or two of the clip's own when none is. */
function plan({ text, before, after }: Step, look: Look) {
  const mix = readPaintMix(text, before, after);
  // While the answer is open, the paints that are named later already wait on the board.
  const waiting: Paint[] = [];
  for (let i = 0, open = mix.open; open && i < after.length; i++) {
    const next = readPaintMix(after[i], [...before, text, ...after.slice(0, i)], after.slice(i + 1));
    for (const part of next.parts) if (![...mix.parts, ...waiting].some(known => known.hex === part.hex)) waiting.push(part);
    open = next.open;
  }
  const parts = [...mix.parts, ...waiting].slice(0, 4), later = Math.max(0, parts.length - mix.parts.length);
  if (parts.length || mix.result) return { ...mix, parts, later, named: true };
  const own = [look.primary, look.accent].map((hex, i) => ({ hue: "red" as const, hex, at: .1 + i * .3 }));
  const going = before.length > 0;
  // Red and yellow are the house pair of this look. Any other palette stays marbled.
  const warm = (hex: string, low: number, high: number) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    return r > 150 && b < 120 && g >= low && g < high;
  };
  const orange = warm(look.primary, 0, 110) && warm(look.accent, 150, 255) && pairResult("red", "yellow");
  const open = !going && after.length > 0;
  const result = orange && !open ? { hue: orange, hex: blend(look.primary, look.accent, .5), at: 1 } : null;
  return { parts: own, later: 0, result, open: open && !!orange, held: going ? 2 : 0, settled: false, named: !!orange } satisfies PaintMix & { later: number; named: boolean };
}

/** The whole session on one clock, up to its last picture: when each paint is taken and when the mixture turns. */
function follow(steps: readonly Step[], look: Look) {
  const taken = new Map<string, number>();
  let clock = 0, turn = Infinity, done: Paint | null = null, was: { hex: string; count: number } | null = null;
  type Row = { count: number; slot: boolean; sum: boolean };
  let mix = plan(steps[0], look), shown = null as Row | null, from = null as Row | null;
  steps.forEach((step, index) => {
    if (index) { clock += steps[index - 1].seconds; mix = plan(step, look); }
    // Speech fills the picture except for the held last second.
    const said = (at: number) => .15 + at * max(.6, step.seconds - 1.3);
    const fresh = mix.parts.length - mix.later;
    let last = max(-Infinity, ...taken.values()), added = false;
    const known = mix.parts.filter(part => taken.has(part.hex)).length;
    mix.parts.forEach((part, i) => {
      if (i >= fresh || taken.has(part.hex)) return;
      added = i >= mix.held;
      taken.set(part.hex, added ? last = clock + max(said(part.at), .45 + (i - mix.held) * .95, last - clock + .95) : -9);
    });
    const result = mix.result;
    if (result ? result.hex !== done?.hex || added : done && added) {
      if (done) was = { hex: done.hex, count: known };
      if (result && mix.settled && !done) turn = -9;
      else if (result) {
        const own = result.at < 1, wait = max(0, last - clock + .8);
        turn = clock + min(step.seconds - 1.2, max(own ? said(result.at) - .1 : 0, wait + (own ? .1 : .7)));
      } else turn = Infinity;
      done = result;
    }
    from = shown;
    shown = { count: mix.parts.length, slot: !!(done || was || mix.open), sum: mix.named && mix.parts.length > 1 };
  });
  return { ...mix, slot: shown!.slot, result: done as Paint | null, takes: mix.parts.map(part => taken.get(part.hex) ?? Infinity), turn, was: was as { hex: string; count: number } | null, clock,
    from: (from as Row | null) ?? { count: mix.parts.length, slot: false, sum: false } };
}

/**
 * A palette seen from above. The brush takes each paint when it is said, carries it to the
 * middle and stirs; the mixture keeps its marbling until the words name the new colour.
 * The last of `steps` is drawn; the ones before it lead up to it, so nothing starts again.
 * Returns the point the guide follows.
 */
export function paintPaintMix(
  ctx: Context, steps: readonly Step[], p: number, look: Look, stage: Stage,
): { x: number; y: number } {
  const { paper, ink } = look;
  const { parts, result, slot, held, named, takes, turn, was, clock, from } = follow(steps, look);
  const here = p * steps[steps.length - 1].seconds, now = clock + here;
  const mixed = result ? ease((now - turn) / .9) : 0;
  const amount = takes.map(t => ease((now - t - .42) / .4));
  const wet = max(0, ...amount), roof = stage.roof ?? 0;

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
  const placed = (i: number, count: number) => count < 3 ? [[-74, -76], [62, -98]][i] ?? spots[i] : spots[i];
  const spot = (i: number) => {
    const [ax, ay] = placed(i, from.count), [bx, by] = placed(i, parts.length), k = ease(here / .4);
    return [ax + (bx - ax) * k, ay + (by - ay) * k];
  };
  parts.forEach((part, i) => {
    const [x, y] = spot(i), touch = ease((now - takes[i] + .16) / .14) * (1 - ease((now - takes[i] - .24) / .2));
    const size = i < from.count ? 1 : pop(here / .34);
    if (size > 0) paint(part.hex, x, y, (39 + 5 * touch) * size, (28 - 6 * touch) * size, i * 1.7 + .4);
  });

  // The well: each paint enters as its own arm of the swirl and turns with the brush.
  const well = { x: 42, y: 34, rx: 92, ry: 62 };
  const start = takes[0] ?? 0;
  const spin = 2.6 * max(0, now - (start < 0 || !takes.length ? 0 : start + .8)) + (start < 0 ? 5 : 0);
  if (wet > 0) {
    const full = (count: number) => max(1, min(2, count));
    const grow = .5 + .5 * ease(amount.reduce((sum, v) => sum + v, 0) / (full(from.count) + (full(parts.length) - full(from.count)) * ease(here / .5)));
    const rx = well.rx * grow, ry = well.ry * grow;
    dab(well.x + 2, well.y + 5, rx, ry, .9); ctx.fillStyle = ink + "30"; ctx.fill();
    ctx.save();
    dab(well.x, well.y, rx, ry, .9); ctx.clip();
    const tone = (i: number) => {
      const hex = was && i < was.count ? was.hex : parts[i].hex;
      return mixed && result ? blend(hex, result.hex, mixed) : hex;
    };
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
    const trail = (hex: string) => {
      for (let i = 0; i < 2; i++) {
        ctx.beginPath(); ctx.arc(0, 0, rx * (.34 + i * .3), spin * .55 + i * 2, spin * .55 + i * 2 + 2.5);
        stroke(blend(hex, i ? "#000000" : "#FFFFFF", .16) + "B0", 7);
      }
    };
    if (was && mixed < 1) { ctx.globalAlpha = 1 - mixed; trail(was.hex); ctx.globalAlpha = 1; }
    if (mixed && result) {
      const flat = ctx.globalAlpha;
      ctx.globalAlpha = flat * ease(mixed / .3) * (.25 + .75 * ease((mixed - .45) / .55)); ctx.fillStyle = result.hex; ctx.fillRect(-140, -140, 280, 280);
      ctx.globalAlpha = flat * ease(mixed / .3); trail(result.hex); ctx.globalAlpha = flat;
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
  const stirred = takes.filter(t => t - .14 < now).slice(was?.count ?? 0);
  const calm = max(result ? ease((now - turn - .9) / .5) : 0, was ? 1 - ease((now - (stirred[0] ?? Infinity) - .42) / .4) : 0);
  const angle = now * 5.2, reach = ease(wet * 1.4) * (1 - .45 * calm);
  let x = well.x + 38 * cos(angle) * reach, y = well.y + 22 * sin(angle) * reach, lift = 20 * (1 - ease(wet * 1.4));
  let tip = "", load = 0, bead = 0;
  takes.forEach((t, i) => {
    if (t < 0) { tip = parts[i].hex; load = 1; return; }
    if (t === Infinity) return;
    const near = i || t > steps[0].seconds ? ease((now - t + .42) / .28) : 1, back = ease((now - t - .24) / .36), at = near * (1 - back);
    const [sx, sy] = spot(i);
    x += (sx - x) * at; y += (sy - y) * at;
    lift = lift * (1 - at) + at * 30 * (1 - ease((now - t + .24) / .14)) + 26 * sin(PI * back) + (i ? 22 * sin(PI * near) : 0);
    // The last paint is wiped off on the way, then the hair soaks up the new one and a drop stays on it.
    load *= 1 - ease((now - t + .42) / .26);
    if (now > t - .14) { tip = parts[i].hex; load = ease((now - t + .14) / .16); bead = ease((now - t - .02) / .2) * (1 - ease((now - t - .56) / .24)); }
  });
  if (was && !stirred.length) tip = was.hex;
  if (mixed && result) { tip = blend(tip || result.hex, result.hex, mixed); load = max(load, mixed); }
  oval(ink + "2E", x + 6, y + 6, 16 + lift * .2, 7);
  lift *= 1 - .4 * roof;
  const handle = 196 - 28 * roof;
  const lean = .6 + roof * (max(.6, Math.acos(sat((198 + y - lift) / (handle + 10)))) - .6);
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
  if (tip && load > 0) { ctx.save(); hair(); ctx.clip(); ctx.fillStyle = tip; ctx.fillRect(-20, 8 - 29 * load, 40, 30); ctx.restore(); }
  hair(); stroke(ink, 4.5);
  if (bead > 0) {
    dab(0, 0, 15 * bead, 17 * bead, now * 3); ctx.fillStyle = tip; ctx.fill(); stroke(ink, 4);
    oval("#FFFFFFC8", -4 * bead, -5 * bead, 4 * bead, 2.5 * bead, -.4);
  }
  ctx.restore();
  ctx.restore();

  // The sum in paint: what goes in, and an open ring until the new colour is known.
  if (named && stage.sum !== null && parts.length > 1) {
    const total = parts.length + (slot ? 1 : 0), kept = from.sum && !stage.sumNew, moved = ease(here / .4);
    const old = from.count + (from.slot ? 1 : 0), step = (count: number) => min(108, 372 / count);
    const at = (i: number, count: number) => 270 + step(count) * (i - (count - 1) / 2);
    const gap = kept ? step(old) + (step(total) - step(old)) * moved : step(total), size = min(30, gap * .3);
    const arrive = takes.map(t => pop((now - t - .2) / .34));
    // Every place in the sum waits as an open ring, so the first paint is never a lone blob.
    const laid = held && steps.length < 2 ? 1 : sat(here / .3);
    const ring = (x: number, alpha: number) => {
      if (alpha <= 0) return;
      ctx.save(); ctx.globalAlpha *= alpha; ctx.setLineDash([9, 8]); ctx.lineDashOffset = -now * 14;
      ctx.beginPath(); ctx.arc(x, stage.sum!, size, 0, TAU); stroke(ink, 4); ctx.restore();
    };
    const blob = (hex: string, x: number, scale: number, seed: number, alpha: number) => {
      if (scale <= 0) return;
      ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(x, stage.sum!); ctx.scale(scale, scale); paint(hex, 0, 0, size, size * .9, seed); ctx.restore();
    };
    for (let i = 0; i < total; i++) {
      const answer = i === parts.length, stood = kept && (answer ? from.slot : i < from.count), shown = stood ? 1 : laid;
      const was0 = at(answer ? from.count : i, old), cx = stood ? was0 + (at(i, total) - was0) * moved : at(i, total);
      if (!answer) {
        ring(cx, shown * (1 - sat(arrive[i] * 1.6)));
        blob(parts[i].hex, cx, arrive[i], i * 1.7 + .4, shown);
      } else {
        // A finished colour leaves its place when another paint goes in.
        const next = was ? takes[was.count] : undefined, known = was && next === undefined ? 1 : pop((now - turn - .45) / .4);
        const left = was && next !== undefined ? 1 - ease((now - next - .42) / .3) : 0;
        ring(cx, shown * (1 - sat(known)) * (1 - left));
        if (left) blob(was!.hex, cx, left * 1.18, 2.2, shown);
        else if (result) blob(was && next === undefined ? blend(was.hex, result.hex, mixed) : result.hex, cx, known * 1.18, 2.2, shown);
      }
      if (i) {
        const mx = cx - gap / 2;
        ctx.save(); ctx.globalAlpha *= shown; ctx.beginPath();
        if (answer) { ctx.moveTo(mx - 10, stage.sum - 6); ctx.lineTo(mx + 10, stage.sum - 6); ctx.moveTo(mx - 10, stage.sum + 6); ctx.lineTo(mx + 10, stage.sum + 6); }
        else { ctx.moveTo(mx - 10, stage.sum); ctx.lineTo(mx + 10, stage.sum); ctx.moveTo(mx, stage.sum - 10); ctx.lineTo(mx, stage.sum + 10); }
        stroke(ink, 5.5); ctx.restore();
      }
    }
  }
  return { x: stage.x + x * stage.scale, y: stage.y + (y - lift) * stage.scale };
}
