import { motionAction, motionSubject, paintAction } from "./MotionAction";
import { paintArchiveArt } from "./archive-art";
import { paintPaintMix } from "./paint-mix-art";
import type { CardBefore } from "../lib/motion-session";
import { sceneHas, sceneSubject } from "./clip-art-subject";
import { OBJECTS } from "./object-art";
import { pictureWords } from "./picture-words";
import { doodleProp, doodleScene, paintDoodleProp } from "./study-doodle";
import { isFirstLookText } from "../lib/look";
import { mixesPaint } from "../lib/paint-mix";
import { mixFrameColor as blend } from "../lib/motion-frames";
import type { MotionBrandCi, MotionSceneProps, MotionTemplateId } from "../lib/motion-broll-catalog";

type Context = CanvasRenderingContext2D;

// Pick the higher-contrast ink even with a custom, mid-tone brand surface.
export function inkFor(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  });
  return r * .2126 + g * .7152 + b * .0722 > .179 ? "#000000" : "#FFFFFF";
}

/** The everyday objects a list names, each with its place in the sentence from 0 to 1. */
function thingsInTurn(direction: "editorial" | "product", full: string, context: readonly string[]) {
  const out: { kind: NonNullable<ReturnType<typeof motionSubject>>; at: number }[] = [];
  let said = 0;
  for (const phrase of full.split(/\s+/u)) {
    const kind = motionSubject(direction, phrase, context);
    if (kind && (kind in OBJECTS || kind === "lamp-off") && kind !== out[out.length - 1]?.kind)
      out.push({ kind, at: out.length ? said / full.length * .92 : 0 });
    said += phrase.length + 1;
  }
  return out;
}

/** One of three neutral pictures for a card, by its words, and never the one of the card before it. */
export function neutralTurn(full: string, context: readonly string[]): number {
  const own = context.indexOf(full);
  let turn = -1;
  for (const text of [...context.slice(0, Math.max(0, own)), full]) {
    const wish = [...text].reduce((sum, letter) => sum + letter.codePointAt(0)!, 0) % 3;
    turn = wish === turn ? (wish + 1) % 3 : wish;
  }
  return turn;
}

// Rely on the visible subtitle track only when it carries the entire line.
export { captionCoversMotion } from "../lib/motion-visible-copy";

export function paintClipMotionArt(
  ctx: Context, template: MotionTemplateId, props: MotionSceneProps, brand: MotionBrandCi, p: number,
  label: (text: string, y: number, size: number, ink: string, lines: number) => void,
  suppressTopHeader = false,
  overFootage = false,
  coveredByCaptions = false,
  artContext: readonly string[] = [],
  durationMs?: number,
  cardsBefore: readonly CardBefore[] = [],
) {
  const { direction, footage } = brand;
  const firstLook = isFirstLookText();
  let { backgroundColor: paper, primaryColor: primary, accentColor: accent } = brand;
  let movement = 0;
  if (footage) {
    const { before, after } = footage;
    const t = p * p * (3 - 2 * p);
    const tint = blend(before.color, after.color, t);
    // Keep the same ink polarity through the cut. Don't turn a dark story
    // into a bright card or mute type against a midtone source.
    // Cartoon backgrounds can follow the sampled sky or paper much more
    // closely than a tonal photographic grade, subject to the ink test.
    const weight = direction === "night" ? .29 : direction === "illustrated" ? .86 : .44;
    const ink = inkFor(paper);
    for (let w = weight; w >= .02; w -= .02) {
      const tinted = blend(paper, tint, w);
      if (inkFor(tinted) === ink) { paper = tinted; break; }
    }
    primary = blend(primary,tint,.14);
    accent = blend(accent,tint,.1);
    movement = before.movement * (1-t) + after.movement * t;
  }
  const ink = inkFor(paper);
  const dark = ink === "#FFFFFF";
  const night = direction === "night";
  const rise = (delay: number) => 1 - (1 - Math.min(1, Math.max(0, (p - delay) * (night ? 3 : 5)))) ** 3;
  const sway = Math.sin(p * Math.PI * 2) * (footage ? .55 + movement * .65 : 1);
  const text = [props.title, props.subtitle, ...props.items ?? []].join(" ");

  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  function dot(x: number, y: number, r: number, color: string) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  function line(color: string, width: number, ...points: number[]) {
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    if (width) {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
  function glow(x: number, y: number, r: number, color: string) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, color.slice(0, 7) + "00");
    ctx.fillStyle = gradient;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  function bareTrees(shadow: string) {
    for (let i = 0; i < 18; i++) {
      const x = (i % 2 ? 540 : 0) + (i % 2 ? -1 : 1) * ((i * 29) % 125) + p * 17;
      const y = 140 + i * 17;
      line(shadow, 7, x, 510, x - 9, y + 62, x, y);
      line(shadow, 3, x - 9, y + 96, x + 22, y + 46, x + 21, y + 20);
      line(shadow, 3, x - 7, y + 72, x - 27, y + 46, x - 40, y + 20);
    }
  }
  function presenter(focus?: {x:number; y:number}) {
    // The hand points along the ray to the moving subject. Bend the elbow
    // instead of scaling the limb as the target crosses the drawing.
    const reach = rise(.015) * (focus ? 1 - rise(.86) : 1);
    const angle = focus ? Math.atan2(focus.y - 428, focus.x - 98) : -.56;
    const point = angle * reach + .84 * (1 - reach);
    const bend = .88 - .49 * reach + .08 * Math.cos(p * 4 * Math.PI);
    const lean = focus ? Math.sin(angle) * reach : 0;
    const dip = Math.max(0, .35 + lean) * (focus ? reach : 0);
    const hipY = 71 + 17 * dip;
    const neckX = -5 + 16 * lean, neckY = 14 * dip + 1.5 * sway;
    if (focus) {
      ctx.beginPath();
      ctx.ellipse(-4, 129, 51, 6, 0, 0, Math.PI * 2);
      ctx.fillStyle = ink + "24";
      ctx.fill();
      line(ink, 7, -34, 127, -23, 127, -16 + 14 * dip, 99, -12, hipY, 3 + 17 * dip, 99, 15, 126, 30, 126);
    } else {
      const step = Math.sin(p * Math.PI * 4);
      for (const side of [-1, 1]) {
        const knee = -8 + side * 28 * step;
        const ankle = -12 + side * 51 * step;
        const floor = 125 - Math.max(0, side * Math.cos(p * Math.PI * 4)) * 18;
        line(ink, 8, -12, 71, knee + 9, 97, ankle, floor, ankle + 13, floor);
      }
    }
    line(ink, 8, -12, hipY, neckX, neckY);
    line(ink, 7, neckX, neckY + 14, -58 + 8 * sway, 40 + 16 * dip, -28, hipY);
    const elbowX = neckX + 55 * Math.cos(point + bend);
    const elbowY = neckY + 14 + 55 * Math.sin(point + bend);
    const handX = elbowX + 55 * Math.cos(point - bend);
    const handY = elbowY + 55 * Math.sin(point - bend);
    line(ink, 7, neckX, neckY + 14, elbowX, elbowY, handX, handY);
    if (focus) {
      dot(handX, handY, 6, ink);
      line(ink, 5, handX, handY, handX + 14 * Math.cos(point), handY + 14 * Math.sin(point));
    }
    ctx.save();
    ctx.translate(neckX, neckY);
    ctx.rotate(.36 * angle * reach + .04 * sway);
    dot(0, -55, 58, ink);
    dot(0, -55, 51, paper);
    const blink = Math.abs(p - .74) < .018;
    for (const x of [7, 32]) {
      const y = -57 + 10 * Math.sin(angle);
      if (blink) line(ink, 4, x-4,y,x+4,y);
      else dot(x, y, 4, ink);
    }
    ctx.beginPath();
    ctx.moveTo(9, -39);
    ctx.quadraticCurveTo(21, -28 + 3*sway, 33, -40);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.translate(neckX, neckY);
    if (focus) {
      const end = -2 + 6 * sway;
      line(ink, 19, -21, 0, 18, 0);
      line(ink, 15, -4, 6, end, 38);
      line(primary, 9, -4, 6, end, 36);
    } else line(primary, 0, -19, 0, -68, 7, -101, -7 + 12 * sway, -94, 17, -65, 25, -9, 10);
    line(primary, 14, -20, 0, 17, 0);
    ctx.restore();
  }
  const full = props.subtitle?.trim();
  const labels = [props.title, props.badgeText, props.leftText, props.rightText, ...props.items ?? []];
  const automatic = full && labels.every(value => !value || full.includes(value));
  const action = automatic && (motionAction(direction, full) ?? motionSubject(direction, full, artContext));
  // Spoken prices arrive on separate cards. Keep the first amount in view
  // when revealing the second, without inventing a discount or rounding.
  const prices = coveredByCaptions && action === "price" && full?.match(
    /^(ราคา(?:เดิม)?\s*\d[\d,.]*\s*บาท)\s*((?:ลด)?เหลือ\s*\d[\d,.]*\s*บาท)$/u,
  );
  const comparePrices = (y: number, color: string) => {
    if (!prices) return;
    label(prices[1], y, 32, color, 1);
    if (p >= .52) label(prices[2], y + 55, 46, color, 1);
  };
  // Reference colours apply to the subject, without changing the clip's ink,
  // background or explicitly locked palette.
  const subjectColor = action === "park" && brand.followFootage ? blend("#36865B", paper, .12) : primary;
  if (overFootage && automatic && full && footage && direction !== "illustrated" && direction !== "archive") {
    // Leave the upper part of the photograph clear. Ink and lighting belong
    // to the edit, while the photographic detail stays in the media layer.
    const shade = blend(footage.before.color, "#050911", night ? .82 : .9);
    const wash = ctx.createLinearGradient(0, 280, 0, 915);
    wash.addColorStop(0, shade + "00");
    wash.addColorStop(.34, shade + "8A");
    wash.addColorStop(.54, shade + "DF");
    wash.addColorStop(1, shade + "45");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 280, 540, 680);
    const highlight = blend(night ? accent : primary, "#FFFFFF", night ? .18 : .43);
    const appear = rise(.015);
    const t = p * p * (3 - 2 * p);
    const mid = 508 + 10 * (1 - appear);
    ctx.save();
    ctx.globalAlpha = appear;
    if (action === "open-door" || action === "close-door") {
      const open = action === "open-door" ? t : 1 - t;
      const light = blend(highlight, "#FFCF87", .6);
      const x = 302 - open * 47;
      const shaft = ctx.createLinearGradient(0, 423, 0, 575);
      shaft.addColorStop(0, light + "00");
      shaft.addColorStop(.8, light + "DA");
      shaft.addColorStop(1, light + "06");
      glow(290, 491, 42 + 82 * open, light + "59");
      ctx.fillStyle = shaft;
      ctx.beginPath();
      ctx.moveTo(x, 407); ctx.lineTo(303, 408); ctx.lineTo(303, 534);
      ctx.lineTo(330 + open * 38, 575); ctx.lineTo(x - open * 95, 575); ctx.lineTo(x, 534);
      ctx.fill();
      line(light, 2, 237, 534, 237, 419, 303, 419, 303, 534);
      line(light, 2, 237, 419, x, 419 - open * 11, x, 534 + open * 9, 237, 534);
      dot(x - 5, 488, 2.6, light);
      for (let j = 0; j < 22; j++) {
        dot(207 + (j * 61 % 143) + sway * 5, 549 - ((j * 47 + 55 * p) % 123), open * (1 + j % 2), light + "A9");
      }
    } else if (action === "lamp-off" || action === "lamp-on") {
      const light = action === "lamp-on" ? rise(.38) : 1 - rise(.38);
      const gold = "#FFDA94";
      ctx.fillStyle = "rgba(3,11,27," + (.31 * (1 - light)) + ")";
      ctx.fillRect(0, 0, 540, 960);
      ctx.globalAlpha *= light;
      glow(270, mid - 17, 147, gold + "52");
      line(gold + "70", 0, 235, mid, 305, mid, 356, mid + 58, 184, mid + 58);
      line(gold, 0, 248, mid - 50, 292, mid - 50, 305, mid, 235, mid);
      ctx.globalAlpha = appear;
      line("#FFFFFF", 3, 235, mid, 248, mid - 50, 292, mid - 50, 305, mid, 235, mid);
      line("#FFFFFF", 3, 270, mid, 270, mid + 43);
      line("#FFFFFF", 4, 249, mid + 43, 291, mid + 43);
      const pull = mid + 21 + Math.max(0, 1 - Math.abs(p - .42) * 8) * 15;
      line(highlight, 2, 294, mid, 294, pull); dot(294, pull, 4, highlight);
    } else if (action === "unbox" || action === "seal") {
      // Trace the package over the shot. Its colour and material are already
      // visible in the photograph, so avoid imposing a second product design.
      const turn = Math.PI * .85 * (action === "unbox" ? t : 1 - t);
      const dx = 25 * Math.cos(turn), dy = 12 * Math.cos(turn);
      const lift = 36 * Math.sin(turn);
      ctx.translate(270, mid - 13);
      line("#FFFFFF", 3, -50, 0, -50, 39, 0, 64, 50, 39, 50, 0, 0, -24, -50, 0, 0, 24, 50, 0);
      line("#FFFFFF", 3, 0, 24, 0, 64);
      line("#FFF1CB", 3, -50, 0, -50 + dx, dy - lift, dx, -24 + dy - lift, 0, -24);
      line("#FFF1CB", 3, 0, 24, -dx, 24 - dy - lift, 50 - dx, -dy - lift, 50, 0);
    } else if (action) {
      ctx.translate(270, mid - 9);
      ctx.scale(.42, .42);
      ctx.translate(-270, -342);
      paintAction(ctx, action, p, {paper: shade, primary: action === "park" ? subjectColor : highlight, accent, ink: "#FFFFFF"}, full);
    } else {
      // Quiet emphasis for an unsupported sentence. Avoid invented charts,
      // badges or an unrelated generic character on a real shot.
      line(highlight, 4, 270 - 32 * appear, 546, 270 + 32 * appear, 546);
    }
    ctx.restore();
    ctx.textBaseline = "middle";
    ctx.shadowColor = "#000000B0";
    ctx.shadowBlur = 9;
    if (prices) comparePrices(596, "#FFFFFF");
    else if (!coveredByCaptions) label(full, 628 + 9 * (1 - appear), full.length > 32 ? 35 : 42, "#FFFFFF", full.length > 32 ? 3 : 2);
    // Fade the complete ink layer, including its contrast wash. Multiplying
    // only individual shapes would leave dark overlaps on the cut frames.
    const amount = Math.min(1, Math.min(p, 1 - p) / .09);
    if (amount < 1) {
      ctx.shadowColor = "transparent";
      ctx.globalCompositeOperation = "destination-in";
      ctx.globalAlpha = amount * amount * (3 - 2 * amount);
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, 540, 960);
    }
    return;
  }
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, 540, 960);
  if (footage) {
    // Stable grain follows the neighboring detail level without frame flicker.
    const grain = (footage.before.texture + footage.after.texture) / 2;
    ctx.fillStyle = ink;
    ctx.globalAlpha = .065 * grain;
    for (let i = 1; i <= 1300; i++) {
      ctx.fillRect((i * 347 + i*i*17) % 541, (i * 829 + i*i*31) % 967, 1.4, 1.4);
    }
    ctx.globalAlpha = 1;
  }
  ctx.save();
  // An authored event takes precedence over a generic subject (a drawing
  // of a bridge, for example, is a different shot from crossing a bridge).
  if (!firstLook && direction === "archive" && automatic && full && paintArchiveArt(ctx, full, p, accent)) {
    ctx.restore();
    if (coveredByCaptions) return;
    ctx.textBaseline = "middle";
    const change = full.match(/^(ก่อน\s+.+?)\s+(หลัง\s+.+)$/u);
    if (change) {
      label(change[1], 550, 33, ink, 2);
      ctx.globalAlpha = rise(.2);
      line(primary, 3, 206, 604, 206 + 128 * rise(.2), 604);
      label(change[2], 678, 36, ink, 2);
    } else label(full, 605, 39, ink, 3);
    return;
  }
  const seconds = durationMs ? durationMs / 1000 : 3.5, last = cardsBefore[cardsBefore.length - 1];
  const actionOf = (copy: string) => motionAction(direction, copy) ?? motionSubject(direction, copy, artContext);
  // When the title above is gone, a drawing glides to its new place instead of jumping there.
  const slid = Math.min(1, p * seconds / .65), slide = slid * slid * (3 - 2 * slid);
  if (action === "palette" && full && !firstLook) {
    // Neighbouring pictures are one session at the same palette, so this one starts where the last stopped.
    const here = artContext.indexOf(full);
    const isPalette = (copy: string) => actionOf(copy) === "palette";
    const near = (texts: readonly string[]) => texts.filter(copy => mixesPaint(copy) || isPalette(copy));
    const run = cardsBefore.slice(cardsBefore.reduce((from, card, i) => isPalette(card.text) ? from : i + 1, 0));
    const before = near(artContext.slice(0, Math.max(0, here - run.length))), after = here < 0 ? [] : near(artContext.slice(here + 1));
    const texts = [...run.map(card => card.text), full];
    const steps = texts.map((copy, i) => ({
      text: copy, before: [...before, ...texts.slice(0, i)], after: [...near(texts.slice(i + 1)), ...after],
      seconds: run[i]?.seconds ?? seconds,
    }));
    const from = run[run.length - 1], place = (under: boolean, captioned: boolean) => under ? 446 : captioned ? 404 : 350;
    const to = place(suppressTopHeader, coveredByCaptions), start = from ? place(from.underTitle, from.captioned) : to;
    const top = start + (to - start) * slide;
    const roof = suppressTopHeader ? 1 : from?.underTitle ? 1 - slide : 0;
    // Under a title the sum already stands where the next caption leaves room for it.
    const row = (under: boolean, captioned: boolean, copy: string) => captioned ? under ? 212 : 254 : copy.length > 32 ? null : 210;
    const sum = row(suppressTopHeader, coveredByCaptions, full), sumWas = from ? row(from.underTitle, from.captioned, from.text) : null;
    for (let x = 15; x < 540; x += 25) for (let y = 12; y < 712; y += 25) dot(x, y, 1, ink + "16");
    const long = full.length > 32;
    const focus = paintPaintMix(ctx, steps, p, {paper, ink, primary, accent},
      {x: 318, y: top, scale: .95, sum: sum === null ? null : top + (sumWas === null ? sum : sumWas + (sum - sumWas) * slide), roof, sumNew: sumWas === null});
    const guide = {x: 78, y: top + 104};
    ctx.translate(guide.x, guide.y);
    ctx.scale(.84, .84);
    presenter({x: focus.x - guide.x + 98, y: focus.y - guide.y + 428});
    ctx.restore();
    ctx.textBaseline = "middle";
    if (!coveredByCaptions) label(full, long ? top + 272 : top + 316, long ? 35 : 42, ink, long ? 3 : 2);
    return;
  }
  // A list of things ("เก็บกุญแจ … ปิดไฟ … พกร่ม") turns to each one as it is said.
  const list = full && !firstLook && (direction === "editorial" || direction === "product") ? thingsInTurn(direction, full, artContext) : [];
  if (list.length > 1 && full) {
    const now = list.reduce((last, item, i) => p >= item.at ? i : last, 0);
    const until = list[now + 1]?.at ?? 1, enter = now ? Math.min(1, (p - list[now].at) / .07) : 1;
    if (coveredByCaptions) ctx.translate(0, 82);
    if (suppressTopHeader) { ctx.translate(270, 548); ctx.scale(.8, .8); ctx.translate(-270, -548); }
    ctx.save();
    ctx.translate(70 * (1 - enter) ** 2, 0);
    ctx.globalAlpha *= enter;
    paintAction(ctx, list[now].kind, Math.min(1, (p - list[now].at) / Math.max(.01, until - list[now].at)), {paper, primary: subjectColor, accent, ink}, full);
    ctx.restore();
    const wide = 64, step = wide + 12, left = 270 - (step * list.length - 12) / 2;
    list.forEach((item, i) => {
      line(ink + "30", 5, left + i * step, 558, left + i * step + wide, 558);
      const k = i < now ? 1 : i > now ? 0 : Math.min(1, (p - item.at) / Math.max(.01, until - item.at) * 1.15);
      if (k > 0) line(primary, 5, left + i * step, 558, left + i * step + wide * k, 558);
    });
    ctx.restore();
    ctx.textBaseline = "middle";
    if (!coveredByCaptions) label(full, 644, full.length > 32 ? 35 : 42, ink, full.length > 32 ? 3 : 2);
    return;
  }
  if (action && full) {
    // Only step through an explicit three-part instruction. Thai spaces
    // alone don't establish that three phrases are separate stages.
    const stages = full.split(/\s+/);
    const sequence = stages.length === 3 && (
      (action === "sow" && /เตรียมดิน/.test(stages[0]) && /เมล็ด/.test(stages[1]) && /กลบ/.test(stages[2])) ||
      (action === "fold-unfold" && /รีดสัน/.test(stages[1]) && /กางออก|คลี่ออก/.test(stages[2])) ||
      (action === "map" && /ทิศเหนือ/.test(stages[1]) && /ลากเส้น/.test(stages[2]))
    );
    // Let the drawing fill the gap left by the duplicate sentence.
    const spare = coveredByCaptions && !sequence && !prices;
    // The guide stands in both pictures, so it may not change size between them.
    const lastAction = direction === "illustrated" && !suppressTopHeader && last?.underTitle && actionOf(last.text);
    const grows = lastAction && lastAction !== "palette";
    if (spare) ctx.translate(0, suppressTopHeader ? 52 : grows ? 52 + 30 * slide : 82);
    if (suppressTopHeader || grows) {
      const size = suppressTopHeader ? .7 : .7 + .3 * slide;
      ctx.translate(270, 548);
      ctx.scale(size, size);
      ctx.translate(-270, -548);
    }
    if (direction === "illustrated") {
      for (let x = 15; x < 540; x += 25) for (let y = 12; y < 510; y += 25) dot(x, y, 1, ink + "16");
    }
    const guided = direction === "illustrated" && action !== "shadow";
    ctx.save();
    if (guided) {
      ctx.translate(333, 369);
      ctx.scale(.76, .76);
      ctx.translate(-270, -345);
    }
    const focus = paintAction(ctx, action, p, {paper, primary: subjectColor, accent, ink}, full, sequence);
    ctx.restore();
    if (guided && focus) {
      ctx.translate(98, 418);
      ctx.scale(.68, .68);
      presenter({x:333 + .76*(focus.x-270),y:369 + .76*(focus.y-345)});
    }
    ctx.restore();
    ctx.textBaseline = "middle";
    if (sequence) {
      const i = p < .29 ? 0 : p < .62 ? 1 : 2;
      if (!coveredByCaptions) label(stages[i], 614, 41, ink, 2);
      for (let step = 0; step < 3; step++) {
        line(step === i ? primary : ink + "36", 5, 207 + step * 45, 670, 240 + step * 45, 670);
      }
    } else if (prices) comparePrices(suppressTopHeader ? 558 : 538, ink);
    else if (!coveredByCaptions) label(full, 619, full.length > 32 ? 35 : 42, ink, full.length > 32 ? 3 : 2);
    return;
  }
  const steps = props.items ?? [];
  if (direction === "illustrated" && /checklist|progression|flow-diagram/.test(template)
      && steps.length >= 2 && !/\d/.test(text) && !(coveredByCaptions && automatic && !firstLook)
      && props.title === steps[0] && steps.length <= 3) {
    // Draw a notebook and reveal the actual steps in order. No red crosses
    // or success marks that suggest the speaker has judged the outcome.
    ctx.translate(270, 388);
    ctx.rotate(-.035 * (1 - rise(0)));
    ctx.fillStyle = primary;
    ctx.fillRect(-210, -94, 433, 397);
    ctx.fillStyle = paper;
    ctx.fillRect(-217, -107, 432, 397);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 4;
    ctx.strokeRect(-217, -107, 432, 397);
    for (let x = -165; x <= 165; x += 55) line(ink, 8, x, -124, x, -91);
    ctx.restore();
    ctx.textBaseline = "middle";
    steps.forEach((item, i) => {
      const enter = rise(.02 + i * .19);
      const y = 374 + i * 112;
      ctx.globalAlpha = enter;
      line(ink + "35", 2, 86, y + 44, 452, y + 44);
      line(primary, 6, 86, y + 44, 86 + 82 * enter, y + 44);
      label(item, y + 9 * (1 - enter), 31, ink, 2);
    });
    return;
  }
  // Under a title the guide and what it shows stand lower, off its last line, and glide back when it is gone.
  const under = firstLook || direction !== "illustrated" ? 0 : suppressTopHeader ? 1 : last?.underTitle ? 1 - slide : 0;
  if (under && (suppressTopHeader ? coveredByCaptions : last?.captioned)) ctx.translate(0, 88 * under);
  else if (under) {
    // Words of the card itself stand right below: there is only room for a smaller picture.
    ctx.translate(270, 548);
    ctx.scale(1 - .24 * under, 1 - .24 * under);
    ctx.translate(-270, -548);
  }
  const scene = sceneSubject(direction, text) ?? (!firstLook && direction === "product" && /(?:คืน|คุ้ม|ต้น)ทุน|กำไร/u.test(full ?? text) ? "price" : undefined);
  const named = firstLook ? text : pictureWords(text);
  const thing = !firstLook && direction === "illustrated" && automatic && full ? doodleProp(full, true) ?? doodleScene(artContext.slice(0, Math.max(0, artContext.indexOf(full)))) : null;
  // The words name nothing this style can show, so the card is a page with the words on it.
  const wordsAlone = !firstLook && !scene && (night || direction === "archive");
  if (scene === "book") {
    glow(270, 357, 260, primary + "45");
    ctx.translate(270, 355);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side * (.35 + .65 * rise(0)), 1);
      line(primary, 0, 0, -63, 165, -99, 165, 96, 0, 128);
      line(accent, 0, 0, -71, 153, -113, 153, 84, 0, 121);
      for (let i = 0; i < 6; i++) {
        const y = -38 + i * 23;
        line(inkFor(accent) + "70", 3, 19, y, 19 + 110 * rise(i * .06), y - 27 * rise(i * .06));
      }
      ctx.restore();
    }
  } else if (wordsAlone) {
    glow(270, 400, 330, (night ? "#B1CDE7" : accent) + "1C");
    if (night) bareTrees(dark ? paper : ink);
    else for (const side of [-1, 1]) {
      const y = side < 0 ? 252 : 612, reach = 150 * rise(.04);
      line(accent + "B0", 2, 270 - reach, y, 270 - 14, y);
      line(accent + "B0", 2, 270 + 14, y, 270 + reach, y);
      line(accent, 0, 270, y - 7, 277, y, 270, y + 7, 263, y);
    }
  } else if (night || direction === "archive") {
    // Parallax, with the furthest layers barely moving. Leave the shadows intact.
    const light = night ? "#B1CDE7" : accent;
    const shadow = dark ? paper : ink;
    glow(335, 325, 330, light + "54");
    dot(337 - p * 6, 307 - 11 * p, 54, light + "DF");
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.translate((p - .5) * (i + 1) * 12, 0);
      ctx.fillStyle = shadow + ["5A", "9A", "EF"][i];
      ctx.beginPath();
      ctx.moveTo(-50, 535);
      for (let x = -50; x < 600; x += 5) {
        ctx.lineTo(x, 335 + i * 62 + 34 * Math.sin(x / 89 + i * 2) + Math.sin(x) * 3);
      }
      ctx.lineTo(600, 535);
      ctx.fill();
      ctx.restore();
    }
    if (firstLook ? /บ้าน|ห้อง|ประตู|ศาลา|หน้าต่าง|เรือน|house|window/i.test(text) : sceneHas("house", direction, text)) {
      ctx.fillStyle = shadow;
      ctx.fillRect(170, 383, 190, 94);
      line(shadow, 0, 130, 401, 185, 365, 245, 309, 300, 364, 403, 404);
      line(light + "77", 2, 245, 309, 300, 364, 403, 404);
      line(shadow, 5, 315, 364, 315, 330);
      glow(292, 423, 69 + 4 * sway, accent + "55");
      ctx.fillStyle = accent;
      ctx.globalAlpha = .42 + .52 * rise(.18);
      for (let i = 0; i < 4; i++) ctx.fillRect(276 + (i % 2) * 14, 402 + Math.floor(i / 2) * 19, 11, 16);
      ctx.globalAlpha = 1;
    }
    const port = !firstLook && !night && /เรือสินค้า|เรือสำเภา|ท่าเรือ|เมืองท่า|จอดเต็มท่า|merchant ships?|harbou?r/i.test(text);
    if (port) {
      // A trading port has several depths. Only use local architecture when
      // the narration places it in Siam. Other river scenes keep the ferry.
      const siam = /อยุธยา|กรุงศรี|สยาม|เจ้าพระยา|ayutthaya|siam/i.test(text);
      ctx.save();
      ctx.translate((p - .5) * 8, 0);
      if (siam) {
        for (const [x, h] of [[72, 60], [125, 119], [166, 72], [452, 90]]) {
          const tip = 390 - h;
          line(shadow, 0, x - 22, 397, x - 16, tip + 46, x - 6, tip + 24, x, tip, x + 6, tip + 24, x + 16, tip + 46, x + 22, 397);
          line(light + "99", 1.5, x, tip, x + 6, tip + 24, x + 16, tip + 46);
          for (let j = 0; j < 3; j++) line(primary + "88", 2, x - 15 - j, tip + 46 + j * 6, x + 15 + j, tip + 46 + j * 6);
        }
      }
      for (let i = 0; i < 13; i++) {
        const x = i * 46 - 9, y = 370 + i * 13 % 19;
        line(shadow, 0, x - 28, y, x, y - 19, x + 28, y, x + 21, y, x + 21, 414, x - 21, 414, x - 21, y);
        line(primary, 2, x - 28, y, x, y - 19, x + 28, y);
        ctx.fillStyle = accent + "99";
        ctx.fillRect(x - 10, y + 4, 5, 8);
      }
      ctx.restore();
      ctx.fillStyle = paper;
      ctx.fillRect(0, 414, 540, 122);
      const vessel = (x: number, y: number, scale: number, hull: string) => {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(scale, Math.abs(scale));
        ctx.rotate(.014 * sway);
        line(hull, 0, -107, -31, -61, -15, 56, -12, 106, -36, 69, 5, -67, 5);
        line(shadow, 3, -87, -20, -58, -9, 57, -7, 87, -21);
        for (const [mast, height] of [[-33, 136], [29, 100]]) {
          line(hull, 3, mast, -10, mast, -height);
          line(hull, 0, mast, -height + 6, mast - 20, -height + 10, mast, -height + 13);
          line(hull, 0, mast + 10, -height + 18, mast - 23, -height + 32, mast - 40, -48, mast - 33, -26, mast + 17, -33);
          for (let i = 0; i < 5; i++) {
            const yy = -height + 22 + (height - 58) * i / 4;
            line(shadow + "A0", 1.8, mast - 22 - i * 3, yy + 11, mast + 11 + i, yy);
          }
        }
        ctx.restore();
      };
      vessel(77 + p * 18, 416 + sway, .48, primary);
      vessel(461 - p * 22, 428 - sway, -.62, primary);
      vessel(230 + p * 38, 451 + sway * 2, 1.06, accent);
      for (let i = 0; i < 56; i++) {
        const x = (i * 137 + sway * 6) % 540;
        const y = 423 + i * 41 % 81;
        line(accent + "66", 1, x, y, x + 7 + i % 5 * 5, y);
      }
    } else if (!night && (firstLook ? /เรือ|น้ำ|ฝั่ง|ท่า|ทะเล|river|boat/i.test(text) : sceneHas("river", direction, text))) {
      // River, longboat and sail, kept separate from the nocturnal forest.
      ctx.fillStyle = paper;
      ctx.fillRect(0, 415, 540, 120);
      ctx.save();
      ctx.translate(219 + p * 78, 410 + sway * 2);
      line(accent, 0, -86, -16, -54, -7, 62, -7, 95, -28, 66, 4, -48, 4);
      line(accent, 3, 0, -6, 0, -117);
      line(primary, 0, -6, -111, -69, -24, -6, -15);
      line(accent, 0, 5, -103, 51, -26, 5, -16);
      ctx.restore();
      for (let i = 0; i < 52; i++) {
        const x = (i * 137 + sway * 7) % 540;
        const y = 426 + i * 43 % 88;
        line(accent + "66", 1, x, y, x + (i % 6) * 11, y);
      }
    }
    if (night) bareTrees(shadow);
    for (let i = 0; i < 40; i++) dot((i * 139 + p * 24) % 540, 150 + i * 83 % 345 - p * 15, i % 3 + .3, accent + "66");
    const fog = ctx.createLinearGradient(0, 440, 0, 536);
    fog.addColorStop(0, paper + "00");
    fog.addColorStop(1, paper);
    ctx.fillStyle = fog;
    ctx.fillRect(0, 440, 540, 520);
  } else if (direction === "wellness") {
    glow(270, 320, 295, primary + "38");
    const breathe = 1 - Math.cos(2 * Math.PI * p);
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(270, 356, 96 + i * 19 + breathe * 7, 0, Math.PI * 2);
      ctx.strokeStyle = primary + "45";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    dot(270, 356, 92 + 5 * breathe, primary);
    ctx.fillStyle = inkFor(primary);
    ctx.globalAlpha = .84;
    ctx.beginPath();
    if (scene === "sleep") {
      ctx.arc(270, 353, 53, .09 * Math.PI, 1.41 * Math.PI);
      ctx.bezierCurveTo(231, 361, 273, 391, 321, 368);
    } else {
      ctx.moveTo(270, 405);
      ctx.bezierCurveTo(129, 305, 250, 283, 270, 337);
      ctx.bezierCurveTo(290, 283, 411, 305, 270, 405);
    }
    ctx.fill();
    ctx.globalAlpha = 1;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(270 + side * 285, 514);
      ctx.scale(-side, 1);
      ctx.rotate(sway * .035 * side);
      ctx.strokeStyle = primary;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(90, -66, 89, -214);
      ctx.stroke();
      for (let j = 1; j <= 6; j++) {
        const t = j / 7;
        ctx.fillStyle = primary + (j % 2 ? "90" : "50");
        ctx.beginPath();
        ctx.ellipse(90 * t * (2 - t) + (j % 2 ? 18 : -18), -132 * t - 82 * t * t - 24, 13, 35, j % 2 ? .85 : -.58, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  } else if (direction === "illustrated") {
    for (let x = 15; x < 540; x += 25) for (let y = 12; y < 510; y += 25) dot(x, y, 1, ink + "16");
    if (thing) {
      // The guide shows the object the words name.
      const focus = {x: 360, y: 322};
      ctx.save();
      ctx.translate(focus.x, focus.y);
      ctx.scale(rise(.02), rise(.02));
      dot(0, 0, 132, accent + "66");
      ctx.translate(0, 62 + 5 * sway); ctx.scale(1.34, 1.34);
      paintDoodleProp(ctx, thing, p * (durationMs ? durationMs / 1000 : 4), brand, full);
      ctx.restore();
      ctx.translate(112, 376);
      ctx.scale(.92, .92);
      presenter({x: focus.x - 112 + 98, y: focus.y - 376 + 428});
    } else if (!firstLook && !/เวลา|นาที|วินาที|ชั่วโมง|วาด|วงกลม/.test(named)) {
      // The words name nothing to show. A speech bubble, a page and a board take turns: none of them claims a thing.
      const seconds = p * (durationMs ? durationMs / 1000 : 4), turn = neutralTurn(full ?? text, artContext);
      const center = {x: turn ? 372 : 384, y: turn ? 352 : 296};
      ctx.save();
      ctx.translate(center.x, center.y + 4 * sway);
      ctx.scale(rise(.02), rise(.02));
      if (turn === 0) {
        ctx.beginPath();
        ctx.roundRect(-82, -52, 164, 104, 44);
        ctx.fillStyle = accent; ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = 6; ctx.stroke();
        line(accent, 0, -58, 34, -86, 78, -22, 48);
        line(ink, 6, -62, 40, -86, 78, -22, 51);
        for (let i = -1; i < 2; i++) dot(i * 38, -7 * Math.max(0, Math.sin(seconds * 4 - i)), 10, inkFor(accent));
      } else if (turn === 1) {
        ctx.rotate(.05 + .015 * sway);
        line(primary, 0, -70, -86, 92, -86, 92, 116, -70, 116);
        line(paper, 0, -82, -98, 80, -98, 80, 104, -82, 104);
        line(ink, 6, -82, -98, 80, -98, 80, 104, -82, 104, -82, -98);
        dot(0, -98, 11, primary);
        for (let i = 0; i < 5; i++) {
          const k = rise(.08 + i * .07);
          if (k > 0) line(i ? ink + "70" : ink, i ? 6 : 9, -56, -58 + i * 34, -56 + (i === 4 ? 62 : i ? 112 : 84) * k, -58 + i * 34);
        }
      } else {
        line(ink, 7, -58, 84, -78, 152);
        line(ink, 7, 58, 84, 78, 152);
        ctx.beginPath();
        ctx.roundRect(-108, -92, 216, 176, 12);
        ctx.fillStyle = paper; ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = 7; ctx.stroke();
        // One loose line, drawn while the guide talks.
        ctx.beginPath();
        const drawn = rise(.05) * .5 + .5 * Math.min(1, p * 1.6);
        for (let i = 0; i <= 90 * drawn; i++) {
          const a = i * .21;
          ctx.lineTo(-74 + i * 1.62 + 15 * Math.sin(a), -4 - 28 * Math.cos(a));
        }
        ctx.strokeStyle = primary; ctx.lineWidth = 7; ctx.stroke();
      }
      ctx.restore();
      if (turn) {
        ctx.translate(112, 376);
        ctx.scale(.92, .92);
        presenter({x: center.x - 112 + 78, y: center.y - 376 + 428});
      } else {
        ctx.translate(206, 372 + 4 * sway);
        presenter();
      }
    } else {
    ctx.translate(251, 351 + 4 * sway);
    presenter();
    ctx.translate(102, -87);
    ctx.scale(rise(.06), rise(.06));
    dot(0, 0, 27, accent);
    const mark = inkFor(accent);
    if (/เวลา|นาที|วินาที|ชั่วโมง/.test(named)) {
      line(mark, 3, 0, -17, 0, 0, 15 * Math.cos(p * 6), 15 * Math.sin(p * 6));
    } else if (/วาด|วงกลม/.test(text)) {
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2 * rise(.15));
      ctx.strokeStyle = mark;
      ctx.lineWidth = 3;
      ctx.stroke();
    } else line(mark, 4, -7, -1, 0, 7, 9, -4);
    if (firstLook) for (let i = 0; i < 7; i++) {
      ctx.rotate(Math.PI / 4);
      line(primary, 4, 0, 39, 0, 48 + 3 * sway);
    }
    }
  } else {
    glow(270, 345, 255, primary + "45");
    ctx.save();
    ctx.translate(270, 356 + 3 * sway);
    if (scene === "price" && !firstLook) {
      // A tag without a price on it says nothing. Money of any kind is coins.
      for (let i = 0; i < 4; i++) {
        const y = 118 - i * 27 * rise(.03 * i);
        ctx.beginPath();
        ctx.ellipse(-64, y + 13, 82, 27, 0, 0, Math.PI * 2);
        ctx.fillStyle = blend(accent, "#000000", .32); ctx.fill();
        ctx.beginPath();
        ctx.ellipse(-64, y, 82, 27, 0, 0, Math.PI * 2);
        ctx.fillStyle = i % 2 ? blend(accent, "#FFFFFF", .3) : accent; ctx.fill();
      }
      ctx.translate(52, 14);
      ctx.scale(rise(.1), rise(.1));
      dot(5, 7, 102, blend(primary, "#000000", .32));
      dot(0, 0, 102, primary);
      ctx.beginPath();
      ctx.arc(0, 0, 80, 0, Math.PI * 2);
      ctx.strokeStyle = inkFor(primary) + "66"; ctx.lineWidth = 5; ctx.stroke();
      ctx.fillStyle = inkFor(primary);
      ctx.font = `800 104px '${brand.fontFamily}', 'Kanit', 'Noto Sans Thai', sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("฿", 0, 6);
    } else if (scene === "price") {
      ctx.rotate(-.23 + .15 * rise(0));
      line(primary, 0, -137, -72, 65, -72, 141, 0, 65, 72, -137, 72);
      dot(82, 0, 14, paper);
      line(accent, 4, 82, 0, 183, -102, 205, -92);
      const mark = inkFor(primary);
      for (let i = 0; i < 3; i++) line(mark, 9, -96, i * 27 - 28, -96 + (i ? 75 : 116) * rise(.07 * i), i * 27 - 28);
    } else if (scene === "battery") {
      ctx.lineWidth = 9;
      ctx.strokeStyle = ink;
      ctx.beginPath();
      ctx.roundRect(-121, -64, 231, 128, 15);
      ctx.stroke();
      line(ink, 14, 127, -18, 127, 18);
      // A lightning bolt indicates charging without claiming a charge percentage.
      ctx.scale(.85 + .15 * rise(.02), .85 + .15 * rise(.02));
      line(primary, 0, 6, -51, -48, 8, -10, 8, -23, 53, 37, -12, 0, -12);
    } else if (scene === "glass") {
      line(accent, 0, -79, -40 + 6 * sway, 79, -40 - 6 * sway, 58, 95, -58, 95);
      line(ink, 7, -96, -104, -62, 108, 62, 108, 96, -104, -96, -104);
      line(primary, 8, -68, -78, -49, 45);
    } else if (scene === "scale") {
      line(primary, 0, -122, 99, -87, -38, 87, -38, 122, 99);
      line(ink, 8, -119, -66, 119, -66);
      dot(0, 28, 47, paper);
      line(ink, 6, 0, 28, 22 * rise(.11), 1);
      dot(0, 28, 6, ink);
    } else if (scene === "rain") {
      dot(-66, -39, 43, ink);
      dot(0, -68, 63, ink);
      dot(68, -42, 46, ink);
      line(ink, 0, -66, -41, 68, -42, 68, 4, -66, 4);
      for (let i = 0; i < 7; i++) {
        const y = 23 + (i * 41 + p * 200) % 89;
        line(accent, 6, -80 + i * 28, y, -87 + i * 28, y + 16);
      }
    } else if (scene === "clock") {
      dot(0, 0, 110, primary);
      dot(0, 0, 100, paper);
      for (let i = 0; i < 12; i++) dot(82 * Math.sin(i * Math.PI / 6), 82 * Math.cos(i * Math.PI / 6), 3, ink);
      line(ink, 7, -33, -31, 0, 0, 68 * Math.cos(p * 4), 68 * Math.sin(p * 4));
    } else if (direction === "product" && !firstLook && !/พัสดุ|กล่อง|แพ็[กค]|สินค้า|ของขวัญ|จัดส่ง|ส่ง(?:ของ|ฟรี)|ขนส่ง|(?:ซื้อ|สั่ง|ขาย)ของ|\b(?:parcel|package|box|unbox\w*|deliver\w*|products?)\b/iu.test(full ?? text)) {
      // The words name nothing this style can draw: calm rings, and no thing nobody spoke of.
      for (let i = 0; i < 3; i++) {
        const k = rise(.05 * i), turn = p * (i % 2 ? -2.2 : 1.6) + i * 2.1;
        ctx.lineWidth = 10 - 2 * i;
        ctx.strokeStyle = (i % 2 ? accent : primary) + (i === 2 ? "66" : "c0");
        ctx.beginPath();
        ctx.arc(0, 0, (50 + i * 34) * k, turn, turn + 4.4);
        ctx.stroke();
      }
      dot(0, 0, 21 + 2 * sway, primary);
    } else if (direction === "product") {
      ctx.translate(0, -5);
      line(primary, 0, -100, -57, 0, -108, 100, -57, 0, -5);
      line(accent, 0, -100, -48, -5, 2, -5, 119, -100, 65);
      line(primary, 0, 100, -48, 5, 2, 5, 119, 100, 65);
      line(paper, 9, -53, -81, 54, -30, 54, 10);
    } else if (scene === "city" || firstLook && /เมือง|ตึก|อาคาร|ตลาด|กรุงเทพ|city|town/i.test(text)) {
      ctx.translate(-270, -356 - 3 * sway);
      for (let i = 0; i < 12; i++) {
        const h = (70 + (i * 113) % 145) * rise(i * .018);
        ctx.fillStyle = (i % 4 === 0 ? primary : ink) + "73";
        const x = 38 + i * 39 - p * 9;
        ctx.fillRect(x, 469 - h, 34, h);
        ctx.fillStyle = paper;
        for (let y = 480 - h; y < 454; y += 16) ctx.fillRect(x + 8, y, 17, 5);
      }
    } else {
      // A restrained folding sheet for general editorial inserts.

      ctx.rotate(-.08 + .08 * rise(0));
      ctx.fillStyle = primary;
      ctx.fillRect(-99, -98, 210, 213);
      ctx.fillStyle = ink;
      ctx.fillRect(-112, -113, 210, 213);
      ctx.fillStyle = primary;
      ctx.fillRect(-89, -88, 163 * rise(.04), 26);
      ctx.fillStyle = paper;
      for (let i = 0; i < 6; i++) ctx.fillRect(-89, i * 20 - 37, (i === 5 ? 81 : 163) * rise(.06 + .04 * i), 6);
    }
    ctx.restore();
  }
  ctx.restore();

  // Keep the headline and caption zones clear. Numbers are typeset verbatim,
  // never converted into a percentage or an invented scale.
  if (coveredByCaptions && automatic && !firstLook) return;
  ctx.textBaseline = "middle";
  if (wordsAlone && automatic) {
    ctx.globalAlpha = rise(0);
    label(full, 432 + 10 * (1 - rise(0)), full.length > 60 ? 38 : full.length > 32 ? 44 : 52, ink, 5);
    return;
  }
  if (wordsAlone) ctx.translate(0, -170);
  if (automatic && (/\d/.test(full) || !props.items?.length)) {
    // Short titles and extracted list items can drop a unit, a second price or
    // the end of a Thai compound. Prefer the intact sentence when it covers
    // every label. Keep a separate path for an explicitly authored comparison.
    const reveal = rise(0);
    ctx.globalAlpha = .35 + .65 * reveal;
    if (!coveredByCaptions) label(full, 616 + (1 - reveal) * 8, full.length > 32 ? 35 : 42, ink, full.length > 32 ? 3 : 2);
    return;
  }
  if (/versus|before-after|pricing-verdict/.test(template) && props.leftText && props.rightText
      && props.leftText !== props.rightText) {
    label(props.leftText, 569, 38, ink, 2);
    ctx.globalAlpha = rise(.17);
    line(primary, 3, 204, 618, 204 + 132 * rise(.17), 618);
    label(props.rightText, 669, 38, ink, 2);
    return;
  }
  const title = props.title || props.subtitle || props.items?.[0] || "";
  const values = [props.badgeText, ...props.items ?? [], props.leftText, props.rightText];
  const details = [...new Set(values.filter((v): v is string => !!v && !title.includes(v)))];
  // Avoid repeating an abbreviated label already present in a longer line.
  for (let i = details.length - 1; i >= 0; i--) {
    if (details.some(other => other !== details[i] && other.includes(details[i]))) details.splice(i, 1);
  }
  if (!details.length && props.subtitle && !props.subtitle.includes(title)) details.push(props.subtitle);
  const reveal = rise(0);
  ctx.globalAlpha = .35 + .65 * reveal;
  label(title, (details.length ? 566 : 602) + 12 * (1 - reveal), 43, ink, 2);
  ctx.globalAlpha = 1;
  if (details.length) {
    const phase = Math.max(0, (p - .1) / .9) * details.length;
    const index = Math.min(details.length - 1, Math.floor(phase));
    const enter = rise(.1 + .9 * index / details.length - .04);
    ctx.globalAlpha = enter;
    label(details[index], 661 + 10 * (1 - enter), 34, ink, 2);
    if (details.length > 1) for (let i = 0; i < details.length; i++) {
      dot(270 + 16 * (i - (details.length - 1) / 2), 721, i === index ? 4 : 2, i === index ? primary : ink + "66");
    }
  }
}
