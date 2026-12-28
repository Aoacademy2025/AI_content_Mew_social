import { assertedVisualClauses } from "./MotionAction";

type Context = CanvasRenderingContext2D;
type Paint = string | CanvasGradient;

function ease(p: number, start: number, end: number) {
  const t = Math.max(0, Math.min(1, (p - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function brushes(ctx: Context) {
  function shade(top: number, bottom: number, ...colors: string[]) {
    const gradient = ctx.createLinearGradient(0, top, 0, bottom);
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    return gradient;
  }
  function fill(color: Paint) {
    ctx.fillStyle = color;
    ctx.fill();
  }
  function stroke(color: Paint, width: number) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  function path(...points: number[]) {
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  }
  function line(color: Paint, width: number, ...points: number[]) {
    path(...points);
    stroke(color, width);
  }
  function oval(x: number, y: number, rx: number, ry: number, color: Paint) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    fill(color);
  }
  function halo(x: number, y: number, r: number, color: string) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, color.slice(0, 7) + "00");
    ctx.fillStyle = gradient;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  function glint(x: number, y: number, r: number) {
    halo(x, y, r * 2, "#FFBC42BC");
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-.25);
    const k = .12 * r;
    path(0, -r);
    ctx.quadraticCurveTo(k, -k, r, 0);
    ctx.quadraticCurveTo(k, k, 0, r);
    ctx.quadraticCurveTo(-k, k, -r, 0);
    ctx.quadraticCurveTo(-k, -k, 0, -r);
    fill("#FFFFE2");
    ctx.restore();
  }
  return { shade, fill, stroke, path, line, oval, halo, glint };
}

function sword(ctx: Context, p: number) {
  const { shade, fill, stroke, path, line, oval, halo, glint } = brushes(ctx);
  const lower = ease(p, .13, .79);
  const gold = shade(-19, 19, "#A45818", "#FFF8A8", "#E49B37", "#7C350F", "#FFDA71");
  const edge = "#FFDD88";
  const dark = "#491D12";

  // Velvet bolster, with a curved row of gold embroidery below the piping.
  oval(270, 473, 222, 19, "#10060462");
  path(50, 428);
  ctx.bezierCurveTo(50, 397, 78, 391, 270, 391);
  ctx.bezierCurveTo(462, 391, 490, 397, 490, 428);
  ctx.quadraticCurveTo(493, 472, 453, 476);
  ctx.quadraticCurveTo(270, 496, 87, 476);
  ctx.quadraticCurveTo(47, 472, 50, 428);
  fill(shade(390, 484, "#802219", "#C2482B", "#8E1924", "#4B0B19", "#280812"));
  stroke("#9A542D", 1.6);
  for (let i = -6; i <= 6; i++) {
    const x = 270 + i * 31;
    const y = 464 - i * i * .31;
    line("#E39053AC", 1.2, x - 15.5, y, x, y - 11, x + 15.5, y, x, y + 11, x - 15.5, y);
    oval(x, y, 2, 2, edge);
  }
  for (const y of [436, 470]) {
    path(55, y);
    ctx.quadraticCurveTo(270, y + 29, 485, y);
    stroke(dark, 5);
    stroke("#F1B156", 1.9);
  }
  oval(270, 419, 203, 12, "#2E041042");
  oval(269, 421, 201, 8, "rgba(34,0,10," + (.1 + lower * .55) + ")");

  // Pivot at the pommel so the blade lands without sliding through the cushion.
  ctx.translate(83 - 31 * lower, 414 - 4 * lower);
  ctx.rotate(-.52 + .5 * lower);
  ctx.translate(116, 0);
  halo(90, -6, 114, "#FFB73F24");
  path(0, -14);
  ctx.bezierCurveTo(112, -10, 256, -17, 330, -52);
  ctx.bezierCurveTo(298, -4, 140, 22, 0, 18);
  ctx.closePath();
  fill(shade(-35, 19, "#EFFCFF", "#7F9BA6", "#FFFEF5", "#95A5A9", "#FFFADE"));
  stroke(dark, 4);
  stroke("#FFF0B5", 1.8);
  ctx.save();
  ctx.clip();
  path(0, 5);
  ctx.bezierCurveTo(145, 9, 279, -13, 330, -52);
  ctx.lineTo(330, 26);
  ctx.lineTo(0, 26);
  fill("#FFFEEC");
  path(10, -6);
  ctx.bezierCurveTo(117, -3, 250, -12, 316, -43);
  stroke("#445566", 3.3);
  stroke("#E4F6FF", 1.1);
  const sweep = 15 + 320 * ease(p, .04, .64);
  for (const offset of [0, 32]) {
    const x = sweep + offset;
    line("#FFFFFFC9", offset ? 8 : 32, x - 45, 45, x + 45, -75);
  }
  ctx.restore();

  // Braided grip and chased gold fittings.
  line(dark, 26, -102, 0, -4, 0);
  line(shade(-11, 11, "#190E10", "#863F25", "#190711"), 21, -102, 0, -4, 0);
  for (let x = -97; x < -21; x += 12) {
    line("#B05922", 3, x, 9, x + 11, -9);
    line(edge, 3.5, x, -9, x + 11, 9);
  }
  for (const x of [-105, -19]) {
    line(dark, 6, x - 5, -13, x - 5, 13);
    ctx.fillStyle = gold;
    ctx.fillRect(x - 6, -14, 13, 28);
    line(edge, 2, x + 4, -13, x + 4, 13);
  }
  oval(-114, 0, 10, 17, gold);
  stroke(edge, 1.4);
  for (const side of [1, -1]) {
    ctx.save();
    ctx.scale(1, side);
    path(-14, 0, -14, -17);
    ctx.bezierCurveTo(-17, -29, -5, -30, -19, -44);
    ctx.bezierCurveTo(9, -42, -7, -19, 24, -21);
    ctx.lineTo(60, -4);
    ctx.lineTo(29, -5);
    ctx.lineTo(21, 0);
    fill(gold);
    stroke(dark, 3.5);
    stroke(edge, 1.5);
    line("#763511", 2, -8, -27, 2, -16, 19, -15, 36, -9);
    ctx.restore();
  }
  path(-20, 0, 0, -23, 27, 0, 0, 23, -20, 0);
  fill(gold);
  stroke(edge, 2);
  path(-11, 0, 0, -15, 16, 0, 0, 15, -11, 0);
  fill(shade(-15, 15, "#FFA06F", "#CE1035", "#61021D"));
  stroke(dark, 2.5);
  line("#FFCEA3", 2, -6, -2, 0, -10, 6, -5);
  glint(329, -51, 10 + 19 * Math.exp(-(((p - .21) * 8) ** 2)) + 8 * lower);
  glint(-6, -10, 4 + 21 * Math.exp(-(((p - .82) * 9) ** 2)));
}

function blueprint(ctx: Context, p: number) {
  const { shade, fill, stroke, path, line, oval, glint } = brushes(ctx);
  const reveal = ease(p, .11, .84);
  const curl = 47 * (1 - ease(p, 0, .34));
  const top = 141 + curl, bottom = 461 - curl;
  ctx.translate(270, 300);
  ctx.rotate(-.065 + .08 * ease(p, 0, 1));
  ctx.translate(-270, -300);
  oval(270, bottom + 16, 215, 16, "#09070E66");
  ctx.fillStyle = shade(top, bottom, "#925221", "#F0C98D", "#FFE4AC", "#E9B978", "#955220");
  ctx.fillRect(53, top, 434, bottom - top);

  // Both drawing passes share the same construction lines. A diagonal wash
  // replaces the pencil elevation with its finished cyanotype.
  function elevation(blue: boolean) {
    const ink = blue ? "#D2F8FF" : "#73421D";
    const detail = blue ? "#7CCFE6" : "#97653D";
    const brass = blue ? "#FFD788" : "#87532F";
    if (blue) {
      ctx.fillStyle = shade(141, 461, "#122438", "#175476", "#0A3554", "#081C35");
      ctx.fillRect(53, top, 434, bottom - top);
    }
    const grid = detail + "38";
    for (let x = 70; x <= 470; x += 20) line(grid, .8, x, 150, x, 450);
    for (let y = 150; y <= 450; y += 20) line(grid, .8, 70, y, 470, y);
    ctx.strokeStyle = brass;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(66, 155, 408, 292);
    ctx.setLineDash([7, 6]);
    line(detail, 1.2, 270, 161, 270, 438);
    ctx.beginPath();
    ctx.arc(270, 364, 167, Math.PI, Math.PI * 2);
    stroke(detail, 1.2);
    ctx.setLineDash([]);
    for (let i = -15; i <= 15; i++) {
      const a = i * Math.PI / 36;
      const dx = Math.sin(a), dy = -Math.cos(a);
      const r = i % 3 ? 173 : 180;
      line(brass, 1.4, 270 + dx * 168, 364 + dy * 168, 270 + dx * r, 364 + dy * r);
    }

    // The arch is a parabola. Use the same height for truss nodes and ribs.
    const arch = (x: number) => 291 + 93 * ((x - 270) / 144) ** 2;
    for (let x = 126; x < 414; x += 18) {
      line(detail, 1.6, x, 269, x, arch(x), x + 18, 269);
      if (blue) line(ink, 1, x, 269, x + 18, arch(x + 18));
    }
    for (const offset of [0, 13]) {
      path(126, 384 + offset);
      ctx.quadraticCurveTo(270, 198 + offset, 414, 384 + offset);
      stroke(ink, blue ? 4 : 2.4);
    }
    for (let x = 126; x <= 414; x += 9) {
      line(brass, 1.3, x, arch(x) + 2, x, arch(x) + 11);
    }
    for (const x of [117, 423]) {
      const foot = blue ? "#123654" : "#EDC287";
      path(x - 12, 266, x + 12, 266, x + 17, 391, x - 17, 391, x - 12, 266);
      fill(foot);
      stroke(ink, 2.6);
      for (let i = -1; i <= 1; i++) line(detail, 1.5, x + i * 6, 282, x + i * 7, 381);
      for (const y of [275, 389, 396]) line(ink, 4, x - 20, y, x + 20, y);
      line(ink, 3, x, 249, x, 203);
      path(x - 9, 207, x - 6, 191, x, 183, x + 6, 191, x + 9, 207, x - 9, 207);
      fill(brass);
      stroke(ink, 1.5);
      line(brass, 2, x, 185, x, 175);
      for (const side of [-1, 1]) {
        path(x, 239);
        ctx.quadraticCurveTo(x + side * 4, 222, x + side * 13, 223);
        stroke(ink, 1.8);
        oval(x + side * 13, 220, 3.5, 5, brass);
      }
      // Dimension marks reference the pier centres.
      line(detail, 1, x, 401, x, 433);
      line(brass, 2, x - 4, 428, x + 4, 416);
    }
    line(brass, 1.4, 108, 422, 432, 422);
    for (let x = 78; x < 470; x += 8) line(detail, 1.6, x, 247, x, 259);
    for (const y of [246, 259, 268]) line(ink, y === 246 ? 2 : 3, 74, y, 466, y);
    line(brass, 2, 75, 263, 465, 263);
    for (let x = 142; x <= 398; x += 32) {
      line(ink, 2.5, x, 259, x, 242);
      oval(x, 240, 2.8, 2.8, brass);
    }
    for (let i = 0; i < 4; i++) {
      const w = [66, 114, 89, 43][i];
      line(detail, 1.2, 270 - w, 379 + i * 7, 270 + w, 379 + i * 7);
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(53, top, 434, bottom - top);
  ctx.clip();
  elevation(false);
  const x = -12 + 570 * reveal;
  path(53, top, x + 55, top, x - 55, bottom, 53, bottom);
  ctx.clip();
  elevation(true);
  line("#FFE4A1", 3, x + 55, top, x - 55, bottom);
  ctx.restore();

  for (const y of [top, bottom]) {
    const roll = shade(y - 15, y + 15, "#80461F", "#FBD491", "#FFE8B0", "#D18B47", "#713311");
    ctx.fillStyle = roll;
    ctx.fillRect(46, y - 15, 448, 30);
    oval(46, y, 7, 15, "#ECB56D");
    oval(46, y, 4, 11, "#703311");
    oval(494, y, 7, 15, roll);
    for (const start of [61, 468]) {
      ctx.fillStyle = shade(y - 15, y + 15, "#74350C", "#FFED99", "#CA7E25", "#632613");
      ctx.fillRect(start, y - 15, 10, 30);
      line("#FFE39B", 1.3, start + 2, y - 13, start + 2, y + 12);
    }
  }
  if (x > 53 && x < 487) glint(x, 301, 15);
  if (reveal > .8) glint(423, 192, 12 * ease(reveal, .8, 1));
}

/** The one event of an archive line that has its own drawing. */
export function archiveEvent(text: string): "sword" | "blueprint" | undefined {
  const clauses = assertedVisualClauses(text)
    .filter(s => !/ปราศจาก|ยกเว้น|เว้นแต่|มิได้|มิใช่|หาได้|งดใช้/u.test(s))
    .map(s => s.replace(/\s/gu, ""));
  if (clauses.some(s => /ดาบ(?!ตำรวจ|สองคม)/u.test(s))) return "sword";
  if (clauses.some(s => /(?:ร่าง|เขียน)แบบ/u.test(s) && /สะพาน(?!ฟัน|จมูก)/u.test(s))) return "blueprint";
}

export function paintArchiveArt(ctx: Context, text: string, p: number, accent: string): boolean {
  const event = archiveEvent(text);
  if (!event) return false;

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.rect(0, 100, 540, 405);
  ctx.clip();
  const { halo, oval } = brushes(ctx);
  halo(270, 301, 201, accent + "35");
  for (let i = 0; i < 44; i++) {
    const x = 30 + (i * 173 % 480) + 7 * Math.sin(i + 4 * p);
    const y = 125 + (i * 107 % 360) - p * (16 + i % 54);
    const r = .9 + .7 * Math.sin(i * 5 + 8 * p);
    oval(x, y, r, r, "#FFE4A69E");
  }
  if (event === "sword") sword(ctx, p);
  else blueprint(ctx, p);
  ctx.restore();
  return true;
}
