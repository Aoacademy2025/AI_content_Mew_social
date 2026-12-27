import { mixFrameColor as mix } from "../lib/motion-frames";

type Colors = { paper: string; primary: string; accent: string; ink: string };
const { PI, sin, cos, min, max } = Math;

export const OBJECTS = {
  "key-bag": /กุญแจ(?!สำคัญ|มือ|ซอล|เสียง).{0,14}(?:กระเป๋า|เป้)|กระเป๋า.{0,14}กุญแจ(?!สำคัญ|มือ|ซอล|เสียง)/u,
  "door-lock": /(?:(?<!บ)ล็อ[กค](?!อิน|เอา|ราคา|เป้า|ดอก|เรท)|ใส่กลอน|ลงกลอน|ไขกุญแจ|คล้องกุญแจ).{0,10}(?:บ้าน|ประตู|ห้อง|รั้ว)|(?:บ้าน|ประตู|ห้อง)(?:ต้อง|ให้)?ล็อ[กค](?!อิน|เอา|ราคา|เป้า|ดอก|เรท)|ลูกบิดประตู/u,
  key: /กุญแจ(?!สำคัญ|มือ|ซอล|เสียง)/u,
  umbrella: /ร่ม(?!รื่น|เงา|เย็น|ไม้|โพธิ์|ชูชีพ|โกโก้|บิน)/u,
  "house-lights": /(?<!เ)ปิด(?:สวิตช์)?ไฟ(?!ล์|ฟ้า|รถ|ฉาย|แดง|เขียว|เลี้ยว|ท้าย).{0,6}(?:ทุกห้อง|ทุกดวง|ทั้งบ้าน|ในบ้าน|หมดบ้าน|ให้หมด|ให้ครบ)/u,
} as const;
export type ObjectArt = keyof typeof OBJECTS;

/** What is asked for: a reminder ("อย่าลืม…") counts, everything after a denial does not. */
export const remindedText = (text: string) => text.replace(/(?:อย่า|ห้าม|ไม่)\s*ลืม(?:ที่จะ)?|\s/gu, "")
  .split(/ไม่(?:ต้อง|มี|เอา|พก|ใช้|ได้|ปิด)|อย่า(?!ง)|ห้าม|แทนที่จะ|ยกเว้น|ไร้/u)[0];

/** An everyday object the words name. */
export function objectSubject(text: string): ObjectArt | undefined {
  const plain = remindedText(text);
  // One thing or another: neither is settled yet.
  if (/หรือ(?!เปล่า|ยัง|ไม่)/u.test(plain)) return undefined;
  return (Object.keys(OBJECTS) as ObjectArt[]).find(kind => OBJECTS[kind].test(plain));
}

/** Drawn around (270, 345) in the 540-wide design space. A pure function of progress. */
export function paintObject(ctx: CanvasRenderingContext2D, kind: ObjectArt, p: number, colors: Colors): void {
  const { paper, primary, accent, ink } = colors;
  const dark = ink === "#FFFFFF";
  const phase = (a: number, b: number) => { const t = min(1, max(0, (p - a) / (b - a))); return t * t * (3 - 2 * t); };
  const spread = (hex: string) => { const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return max(...v) - min(...v); };
  // The object wears the clip's colour, or its accent when the main colour is a plain ink.
  const base = spread(primary) > 60 ? primary : spread(accent) > 60 ? accent : mix(primary, "#F59E0B", .8);
  const second = spread(accent) > 60 && accent !== base ? accent : "#FFD98A";
  const hi = mix(base, "#FFE9B8", .5), lo = mix(base, "#5A1E08", .34), deep = mix(base, "#2A0F06", .58);
  const metal = mix(second, dark ? "#FFE3A0" : "#D98E1B", .45), metalLo = mix(second, "#6B3A06", dark ? .4 : .52), shine = mix(second, "#FFFFFF", dark ? .55 : .3);

  const fall = (x0: number, y0: number, x1: number, y1: number, ...stops: string[]) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
    return g;
  };
  const rect = (fill: string | CanvasGradient, x: number, y: number, w: number, h: number, r: number | number[] = 0) => {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fillStyle = fill; ctx.fill();
  };
  const disc = (fill: string | CanvasGradient, x: number, y: number, rx: number, ry = rx) => {
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, 2 * PI); ctx.fillStyle = fill; ctx.fill();
  };
  const line = (color: string | CanvasGradient, width: number, ...xy: number[]) => {
    ctx.beginPath(); ctx.moveTo(xy[0], xy[1]);
    for (let i = 2; i < xy.length; i += 2) ctx.lineTo(xy[i], xy[i + 1]);
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
  };
  const glow = (color: string, x: number, y: number, r: number, amount: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color); g.addColorStop(1, color + "00");
    ctx.save(); ctx.globalAlpha *= amount; ctx.fillStyle = g; ctx.fillRect(x - r, y - r, 2 * r, 2 * r); ctx.restore();
  };
  const shadow = (x: number, y: number, rx: number) => disc((dark ? "#000000" : mix(paper, "#1B2233", .5)) + "66", x, y, rx, 11);
  const drawKey = (x: number, y: number, angle: number, scale: number) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(scale, scale);
    const gold = fall(-20, 0, 24, 0, metal, shine, metalLo);
    rect(gold, -9, 26, 18, 142, 5);
    rect(gold, 6, 112, 27, 15, 3); rect(gold, 6, 138, 19, 15, 3);
    ctx.beginPath(); ctx.arc(0, 0, 44, 0, 2 * PI); ctx.arc(0, -4, 18, 0, 2 * PI, true); ctx.fillStyle = gold; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, 36, PI * .95, PI * 1.6); ctx.strokeStyle = "#FFFFFFB0"; ctx.lineWidth = 5; ctx.stroke();
    line("#FFFFFF88", 4, -3, 50, -3, 150);
    ctx.restore();
  };

  ctx.save();
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  if (kind === "key-bag") {
    const drop = phase(.3, .52), close = phase(.58, .8), settle = sin(phase(.5, .66) * PI);
    glow(base, 270, 330, 260, dark ? .2 : .12);
    shadow(270, 496, 184);
    ctx.translate(270, 488); ctx.scale(1 + .022 * settle, 1 - .035 * settle); ctx.translate(-270, -488);
    // Two thin straps, a mouth that narrows as the zip runs, and a soft body wider at its foot.
    const strap = (lift: number, inset: number, color: string | CanvasGradient) => {
      ctx.beginPath(); ctx.moveTo(182 + inset, 330);
      ctx.bezierCurveTo(176 + inset, 96 - lift, 364 - inset, 96 - lift, 358 - inset, 330);
      ctx.strokeStyle = color; ctx.lineWidth = 13; ctx.stroke();
    };
    strap(26, 14, deep);
    const mouth = 23 - 15 * close;
    disc(mix(deep, "#000000", .3), 270, 296, 128, mouth);
    ctx.beginPath(); ctx.ellipse(270, 296, 128, mouth, 0, PI, 2 * PI); ctx.strokeStyle = lo; ctx.lineWidth = 7; ctx.stroke();
    const hang = 1 - drop;
    if (drop < 1) {
      // The key goes in behind the front edge.
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, 540, 306); ctx.clip();
      drawKey(270 + 5 * sin(p * 18) * hang, 134 + 238 * drop - 8 * sin(p * 9) * hang, .16 + .2 * drop + .07 * sin(p * 14) * hang, .92);
      ctx.restore();
    }
    ctx.beginPath(); ctx.moveTo(142, 296); ctx.bezierCurveTo(200, 296 + mouth * 1.3, 340, 296 + mouth * 1.3, 398, 296);
    ctx.bezierCurveTo(408, 360, 430, 410, 436, 452); ctx.quadraticCurveTo(440, 490, 400, 490);
    ctx.lineTo(140, 490); ctx.quadraticCurveTo(100, 490, 104, 452); ctx.bezierCurveTo(110, 410, 132, 360, 142, 296); ctx.closePath();
    ctx.fillStyle = fall(120, 300, 430, 490, hi, base, lo); ctx.fill();
    ctx.beginPath(); ctx.moveTo(150, 312); ctx.bezierCurveTo(204, 310 + mouth * 1.3, 336, 310 + mouth * 1.3, 390, 312);
    ctx.strokeStyle = deep + "A0"; ctx.lineWidth = 4; ctx.stroke();
    ctx.setLineDash([9, 8]); ctx.beginPath(); ctx.moveTo(116, 462); ctx.quadraticCurveTo(270, 476, 424, 462);
    ctx.strokeStyle = "#FFFFFF90"; ctx.lineWidth = 3; ctx.stroke(); ctx.setLineDash([]);
    strap(0, 0, fall(0, 140, 0, 330, mix(base, hi, .6), lo));
    for (const x of [182, 358]) {
      rect(lo, x - 13, 316, 26, 46, [6, 6, 13, 13]); disc(metal, x, 346, 6); disc("#FFFFFFC8", x - 1.5, 344, 2.4);
    }
    // Front pocket with its flap, and the zip pull that closes the bag.
    rect(fall(0, 380, 0, 456, lo, base), 200, 376, 140, 76, [8, 8, 20, 20]);
    ctx.beginPath(); ctx.moveTo(192, 370); ctx.lineTo(348, 370); ctx.quadraticCurveTo(346, 402, 270, 412); ctx.quadraticCurveTo(194, 402, 192, 370); ctx.closePath();
    ctx.fillStyle = fall(192, 370, 348, 410, hi, base); ctx.fill(); ctx.strokeStyle = lo; ctx.lineWidth = 3; ctx.stroke();
    disc(metalLo, 270, 402, 11); disc(metal, 269, 400, 9); disc("#FFFFFFC0", 266, 397, 3);
    const zx = 156 + 226 * close, zy = 312 + mouth * .98 * sin(PI * (zx - 142) / 256);
    disc(metal, zx, zy, 8); ctx.save(); ctx.translate(zx, zy); ctx.rotate(.5 * sin(p * 22) * (1 - close) - .5 * sin(PI * close)); rect(metalLo, -5, 5, 10, 27, 5); rect(metal, -5, 4, 7, 25, 4); ctx.restore();
  } else if (kind === "key") {
    const swing = .34 * sin(p * 11) * (1 - .75 * phase(.1, .8));
    glow(second, 270, 330, 250, dark ? .2 : .14);
    ctx.translate(270, 168); ctx.rotate(swing);
    ctx.beginPath(); ctx.arc(0, 26, 38, 0, 2 * PI); ctx.strokeStyle = metalLo; ctx.lineWidth = 11; ctx.stroke();
    ctx.beginPath(); ctx.arc(-2, 24, 38, 0, 2 * PI); ctx.strokeStyle = metal; ctx.lineWidth = 6; ctx.stroke();
    ctx.save(); ctx.translate(-20, 58); ctx.rotate(.42 - swing * .5);
    line(metalLo, 5, 0, 0, 0, 34); rect(fall(-34, 0, 34, 0, hi, base, lo), -37, 34, 74, 104, 14);
    disc(paper, 0, 52, 7); line("#FFFFFF90", 5, -18, 84, 18, 84); line("#FFFFFF60", 5, -18, 102, 8, 102);
    ctx.restore();
    drawKey(16, 98, -.2 - swing * .6, 1.22);
  } else if (kind === "umbrella") {
    const enter = phase(-.12, .12), lift = phase(.3, .85), sway = .05 * sin(p * 10);
    glow(base, 280, 320, 260, dark ? .22 : .12);
    ctx.save(); ctx.globalAlpha *= .75 - .3 * lift; shadow(262, 506, 92 - 24 * lift); ctx.restore();
    ctx.translate(266, 366 + 90 * (1 - enter) - 26 * lift); ctx.rotate(.12 + .34 * lift + sway); ctx.globalAlpha *= enter;
    line(mix("#FFFFFF", "#8792A6", .2), 9, 0, -188, 0, -214);
    line(mix("#FFFFFF", "#8792A6", .3), 11, 0, 64, 0, 92);
    ctx.beginPath(); ctx.moveTo(0, 88); ctx.lineTo(0, 134); ctx.bezierCurveTo(2, 184, -62, 180, -56, 134);
    ctx.strokeStyle = fall(-50, 0, 10, 0, base, lo); ctx.lineWidth = 20; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-3, 100); ctx.lineTo(-3, 134); ctx.bezierCurveTo(-3, 168, -46, 170, -51, 140); ctx.strokeStyle = hi + "90"; ctx.lineWidth = 4; ctx.stroke();
    // Folded canopy: three pleats that meet at the tip.
    const pleat = (color: string | CanvasGradient, a: number, b: number, c: number, d: number) => {
      ctx.beginPath(); ctx.moveTo(0, -196); ctx.bezierCurveTo(a, -120, b, -10, c, 66); ctx.lineTo((c + d) / 2, 78); ctx.lineTo(d, 66);
      ctx.bezierCurveTo(d * 1.15, -10, d * .72, -120, 0, -196); ctx.closePath(); ctx.fillStyle = color; ctx.fill();
    };
    pleat(fall(-56, 0, 0, 0, base, lo), -40, -66, -46, 0);
    pleat(fall(0, 0, 60, 0, base, deep), 0, 6, 0, 48);
    pleat(fall(-24, 0, 26, 0, hi, mix(hi, "#FFFFFF", .35), base), -16, -26, -22, 24);
    ctx.save(); ctx.rotate(-.1); rect(fall(-52, 0, 52, 0, lo, deep), -51, 24, 103, 24, 9); disc("#FFFFFFE0", 22, 36, 6); ctx.restore();
  } else if (kind === "door-lock") {
    const turn = phase(.34, .54), bolt = phase(.5, .64), snap = sin(phase(.6, .74) * PI);
    glow(second, 300, 330, 260, dark ? .16 : .1);
    const wall = mix(paper, ink, dark ? .13 : .1), frame = mix(paper, ink, dark ? .3 : .24);
    rect(wall, 60, 138, 420, 374, 24);
    rect(fall(376, 0, 430, 0, frame, mix(frame, "#000000", .2)), 378, 138, 52, 374);
    rect(fall(70, 140, 372, 512, hi, base, lo), 96, 138, 272, 374, [18, 0, 0, 18]);
    for (const [y, h] of [[164, 122], [402, 96]]) {
      rect(lo + "C8", 122, y, 150, h, 10); rect(fall(0, y, 0, y + h, base, mix(base, hi, .5)), 127, y + 5, 143, h - 6, 8);
    }
    rect(deep, 368, 138, 10, 374);
    const silver = fall(280, 0, 360, 0, "#F4F6FA", "#C3CAD8", "#8A93A6");
    rect("#0000002E", 283, 262, 78, 164, 18); rect(silver, 280, 256, 78, 164, 18);
    for (const y of [270, 406]) disc("#6D7689", 319, y, 4);
    // Bolt slides across the gap into the frame.
    rect("#3A4254", 384, 318, 30, 40, 5);
    rect(silver, 352, 324, 18 + 40 * bolt, 28, 4); line("#FFFFFFB0", 3, 356, 330, 364 + 38 * bolt, 330);
    disc("#8A93A6", 319, 338, 27); disc("#E9EDF4", 318, 336, 24);
    ctx.save(); ctx.translate(318, 336); ctx.rotate(PI / 2 * turn);
    rect("#3A4254", -4, -13, 8, 26, 3);
    const inward = 1 - phase(.12, .3);
    ctx.translate(0, 0); ctx.scale(1 + .3 * inward, 1 + .3 * inward); ctx.globalAlpha *= 1 - .9 * max(0, inward - .6) * 2.5;
    ctx.save(); ctx.translate(8 * inward, 58 + 50 * inward); ctx.rotate(PI);
    const gold = fall(-20, 0, 24, 0, metal, shine, metalLo);
    rect(gold, -8, 20, 16, 42, 4); ctx.beginPath(); ctx.arc(0, -4, 34, 0, 2 * PI); ctx.arc(0, -10, 12, 0, 2 * PI, true); ctx.fillStyle = gold; ctx.fill();
    ctx.beginPath(); ctx.arc(0, -4, 27, PI * .1, PI * .7); ctx.strokeStyle = "#FFFFFFB0"; ctx.lineWidth = 4; ctx.stroke();
    ctx.restore(); ctx.restore();
    if (snap > 0) for (let i = -2; i <= 2; i++) {
      const a = i * .42; line(ink, 5, 424 + 14 * cos(a), 338 + 26 * sin(a), 424 + (14 + 22 * snap) * cos(a), 338 + (26 + 24 * snap) * sin(a));
    }
  } else {
    // Rooms go dark one after another while the moon comes up.
    const night = fall(0, 130, 0, 510, "#0B1B3A", "#1D3767", "#2F4C7E"), warm = "#FFD479";
    ctx.save(); ctx.beginPath(); ctx.roundRect(58, 128, 424, 384, 34); ctx.clip();
    ctx.fillStyle = night; ctx.fillRect(58, 128, 424, 384);
    for (let i = 0; i < 26; i++) disc("#FFFFFF", 70 + i * 73 % 404, 140 + i * 47 % 170, 1.2 + i % 3 * .7, 1.2 + i % 3 * .7);
    const moon = phase(.1, .9); glow("#FFF3C9", 414, 212 - 22 * moon, 86, .6 * moon);
    ctx.save(); ctx.translate(414, 212 - 22 * moon);
    ctx.beginPath(); ctx.arc(0, 0, 25, 0, 2 * PI); ctx.clip();
    ctx.beginPath(); ctx.rect(-30, -30, 60, 60); ctx.arc(-10, -8, 22, 0, 2 * PI, true); ctx.fillStyle = "#FFF1C4"; ctx.fill("evenodd"); ctx.restore();
    for (let i = 0; i < 9; i++) disc("#13294F", 58 + i * 54, 486 - i % 3 * 12, 42, 48);
    rect("#0C1C38", 58, 476, 424, 40);
    ctx.restore();
    rect(fall(0, 176, 0, 262, lo, deep), 326, 178, 30, 62, 3);
    rect(fall(140, 0, 400, 0, "#F2E9DC", "#CFC3B4"), 142, 256, 256, 228, 5);
    ctx.beginPath(); ctx.moveTo(114, 266); ctx.lineTo(270, 152); ctx.lineTo(426, 266); ctx.closePath(); ctx.fillStyle = fall(120, 150, 420, 270, hi, base, lo); ctx.fill();
    line(deep + "90", 5, 122, 267, 418, 267);
    const rooms = [[166, 288], [238, 288], [310, 288], [166, 384], [310, 384]];
    rooms.forEach(([x, y], i) => {
      const on = 1 - phase(.12 + i * .14, .17 + i * .14);
      glow(warm, x + 31, y + 34, 76, .55 * on);
      rect("#8C7A68", x - 5, y - 5, 72, 78, 5);
      rect(fall(0, y, 0, y + 68, mix("#203A66", "#FFE7A6", on), mix("#142748", warm, on)), x, y, 62, 68, 2);
      ctx.save(); ctx.globalAlpha *= .3 + .7 * on;
      line("#8C5A22", 2.5, x + 31, y, x + 31, y + 13); ctx.beginPath(); ctx.moveTo(x + 21, y + 24); ctx.lineTo(x + 41, y + 24); ctx.lineTo(x + 36, y + 12); ctx.lineTo(x + 26, y + 12); ctx.closePath(); ctx.fillStyle = lo; ctx.fill();
      ctx.restore();
      line("#8C7A68", 4, x + 31, y + 26, x + 31, y + 68); line("#8C7A68", 4, x, y + 36, x + 62, y + 36);
    });
    rect("#7A5A3E", 240, 386, 60, 98, [6, 6, 0, 0]); rect(fall(240, 0, 300, 0, base, lo), 245, 391, 50, 93, [4, 4, 0, 0]); disc("#FFE7B0", 286, 440, 4);
    rect("#B9AD9E", 228, 480, 84, 9, 3);
  }
  ctx.restore();
}
