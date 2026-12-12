import { mixFrameColor as mix } from "../lib/motion-frames";
import type { MotionBrandCi } from "../lib/motion-broll-catalog";

type Direction = MotionBrandCi["direction"];

// Only animate an action stated in the local copy. Names, comparisons and
// ambiguous or negative instructions retain the existing thematic illustration.
export function motionAction(direction: Direction, text: string) {
  if (/แทนที่จะ|ไม่|อย่า(?!ง)|ห้าม|ยังไม่ได้|ปฏิเสธ|ไร้|ถ้า|หรือ|ไหม|หรือเปล่า|\?|\b(no|not|never|without|don't)\b/i.test(text))
    return;
  const phrase = text.replace(/ค่อย|ช้า\s*ๆ|\s|ๆ/gu, "");
  // Thai เปิด contains ปิด. A mixed command needs more than one action.
  if (/เปิด/.test(phrase) && /(?<!เ)ปิด/.test(phrase)) return;
  if (direction === "night" && /ประตู(?!ใจ|มิติ|เมือง|น้ำ|ชัย)/.test(phrase)) {
    if (/เปิดประตู|ประตู(?:ถูก|แง้ม)?เปิด|แง้มประตู/.test(phrase)) return "open-door";
    if (/ปิดประตู|ประตู(?:ถูก)?ปิด|ประตูกระแทกปิด/.test(phrase)) return "close-door";
  }
  if (direction === "wellness" || direction === "night") {
    if (/(?<!เ)ปิด(?:สวิตช์)?(?:ไฟ(?!ล์|ฟ้า|รถ|ฉาย|แดง|เขียว|เลี้ยว|ท้าย)|โคมไฟ)|ดับไฟก่อนนอน/.test(phrase)) return "lamp-off";
    if (/เปิด(?:สวิตช์)?(?:ไฟ(?!ล์|ฟ้า|รถ|ฉาย|แดง|เขียว|เลี้ยว|ท้าย)|โคมไฟ)/.test(phrase)) return "lamp-on";
  }
  if (direction === "illustrated" || direction === "wellness") {
    if (/เงา.{0,7}ยาวขึ้น/.test(phrase)) return "shadow";
    if (/นาฬิกาทราย/.test(phrase)) return "hourglass";
    if (/แผนที่/.test(phrase) && /ลากเส้น|เดินทาง|เส้นทาง/.test(phrase)) return "map";
    if (/เมล็ด(?:พืช|ถั่ว)?(?:เริ่ม|กำลัง|ค่อย)?งอก|ต้นอ่อน(?:เริ่ม)?งอก|ต้นกล้า(?:เติบโต|โตขึ้น)/.test(phrase)) return "sprout";
    if (/(?:วาง|หยอด|ฝัง|เพาะ|ปลูก|หว่าน)เมล็ด/.test(phrase)) return "sow";
    if (/พับกระดาษ|พับครึ่งรีดสัน|พับกระดาษครึ่ง/.test(phrase)) return /กางออก|คลี่ออก/.test(phrase) ? "fold-unfold" : "fold";
    if (!/เชือก|วงเวียน/.test(phrase) && /(?:วาด|เขียน|ลากเส้นเป็น)(?:รูป)?วงกลม/.test(phrase)) return "draw";
  }
  if (direction === "wellness" || direction === "product" || direction === "illustrated") {
    if (/(?:เท|ริน|เติม)น้ำ(?:ดื่ม|เปล่า)?(?:ลง|ใส่|ใน|เข้า)*แก้ว/.test(phrase)) return "pour";
  }
  if (direction === "product" && !/กล่อง(?:ข้อความ|จดหมาย|แชต|เสียง|รับเข้า)/.test(phrase)) {
    if (/(?:เปิด|แกะ|กาง)(?:ฝา)?กล่อง/.test(phrase)) return "unbox";
    if (/(?:ปิด|พับ)(?:ฝา)?กล่อง/.test(phrase)) return "seal";
    if (/ชาร์จ(?:แบต|ไฟ|เต็ม|โทรศัพท์)/.test(phrase)) return "charge";
    if (/ราคา(?:เดิม)?[\d,.]+บาท(?:ลด)?เหลือ[\d,.]+บาท/.test(phrase)) return "price";
  }
  if (direction === "editorial" && /รถไฟ(?:ฟ้า)?(?:วิ่ง|เคลื่อน|ออกจาก|แล่น|ผ่าน)|ขบวนรถไฟ(?:วิ่ง|ออก|แล่น)/.test(phrase))
    return "rail";
  if (direction === "archive" && /เรือ(?:ข้าม|แล่น|ล่อง|พาย|ผ่าน|ออก|พา)|(?:ล่อง|พาย|นั่ง)เรือ/.test(phrase)) return "ferry";
}

type Action = NonNullable<ReturnType<typeof motionAction>>;
type Paint = string | CanvasGradient;
type Colors = { paper: string; primary: string; accent: string; ink: string };

function ease(p: number, start: number, end: number) {
  const t = Math.max(0, Math.min(1, (p - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

// All coordinates are design pixels. Evaluate each pose directly at the
// requested frame, including particles, so scrubbing and offline rendering agree.
// Illustrated actions return the point the guide follows in these same coordinates.
export function paintAction(
  ctx: CanvasRenderingContext2D,
  action: Action,
  p: number,
  colors: Colors,
  actionText: string,
  sequence = false,
) {
  const { paper, primary, accent, ink } = colors;
  const pi = Math.PI;
  const dim = (amount: number) => mix(paper, ink, amount);
  const phase = (start: number, end: number) => ease(p, start, end);
  function rect(color: Paint, x: number, y: number, w: number, h: number, r = 0) {
    ctx.fillStyle = color;
    if (!r) {
      ctx.fillRect(x, y, w, h);
      return;
    }
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  }
  function oval(color: Paint, x: number, y: number, rx: number, ry = rx, angle = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, 2 * pi);
    ctx.fillStyle = color;
    ctx.fill();
  }
  function path(color: Paint, width: number, ...xy: number[]) {
    ctx.beginPath();
    ctx.moveTo(xy[0], xy[1]);
    for (let i = 2; i < xy.length; i += 2) ctx.lineTo(xy[i], xy[i + 1]);
    if (width) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
  function glow(color: string, x: number, y: number, r: number, opacity: number) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, color + "00");
    ctx.save();
    ctx.globalAlpha *= opacity;
    rect(g, x - r, y - r, 2 * r, 2 * r);
    ctx.restore();
  }
  function wash(y: number, end: number, a: string, b: string) {
    const g = ctx.createLinearGradient(0, y, 0, end);
    g.addColorStop(0, a);
    g.addColorStop(1, b);
    return g;
  }
  function leaf(x: number, y: number, angle: number, len: number, fill: string, vein: string) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-len * 0.48, -len * 0.37, -len * 0.18, -len * 0.85, 0, -len);
    ctx.bezierCurveTo(len * 0.43, -len * 0.78, len * 0.32, -len * 0.25, 0, 0);
    ctx.fillStyle = fill;
    ctx.fill();
    path(vein, 1.6, 0, 0, 0, -len * 0.78);
    ctx.restore();
  }
  if (action === "open-door" || action === "close-door") {
    const open = action === "open-door" ? phase(0.16, 0.91) : 1 - phase(0.12, 0.74);
    const warm = mix(accent, "#FFDB96", 0.42);
    const wall = mix(paper, "#537688", 0.22);
    const deep = mix(paper, "#000000", 0.48);
    // The leaf rotates around a fixed hinge. Project the free edge and
    // cast the widening strip of light from the actual gap on the floor.
    const angle = 1.18 * open,
      z = Math.sin(angle);
    const edge = 186 + 168 * Math.cos(angle),
      top = 177 - 31 * z,
      bottom = 459 + 26 * z;
    rect(wash(110, 460, paper, wall), 0, 100, 540, 360);
    for (const side of [0, 1]) {
      ctx.save();
      if (side) {
        ctx.translate(540, 0);
        ctx.scale(-1, 1);
      }
      path(deep, 0, 0, 90, 103, 154, 103, 462, 0, 529);
      for (let i = 0; i < 5; i++) path(wall, 2, 12 + i * 19, 127 + i * 10, 12 + i * 19, 512 - i * 12);
      path(deep, 5, 103, 452, 173, 452);
      ctx.restore();
    }
    rect(wash(460, 546, wall, paper), 0, 460, 540, 86);
    for (let x = -300; x < 900; x += 85) path(deep + "88", 1, 270 + (x - 270) * 0.22, 460, x, 640);
    for (let j = 0; j < 4; j++) path(deep + "88", 1, 0, 464 + j * j * 7, 540, 464 + j * j * 7);
    rect(deep, 160, 153, 220, 309);
    rect(wall, 169, 161, 202, 298);
    rect(deep, 177, 168, 186, 297);
    rect(wash(177, 460, mix(primary, deep, 0.28), warm), 186, 177, 168, 282);
    path(warm + "87", 0, edge, 458, 354, 458, 354 + 116 * open, 532, edge - 142 * open, 532);
    glow(warm, 342, 403, 191, 0.32 * open);
    for (let i = 0; i < 13; i++) {
      const f = ((i * 37) % 101) / 101;
      oval(warm + "AA", edge + (354 - edge) * f, 230 + ((i * 41 + 146 - 31 * p) % 190), open * (1 + (i % 2)) * 0.85);
    }
    path(deep, 0, 186, 177, edge, top, edge, bottom, 186, 459);
    for (const [a, b] of [
      [0.08, 0.57],
      [0.64, 0.92],
    ]) {
      const dx = (edge - 186) * 0.1;
      path(
        wall,
        3,
        186 + dx,
        177 + 282 * a,
        edge - dx,
        top + (bottom - top) * a,
        edge - dx,
        top + (bottom - top) * b,
        186 + dx,
        177 + 282 * b,
        186 + dx,
        177 + 282 * a,
      );
    }
    path(warm + "AE", 2, edge, top, edge, bottom);
    const knob = edge - (edge - 186) * 0.14;
    oval(deep, knob, 348, 9, 14);
    oval(warm, knob, 344, 6 + z, 6 + z);
    oval("#FFFFFF99", knob - 2, 342, 2);
    rect(wash(498, 552, paper + "00", paper), 0, 498, 540, 54);
    return;
  }
  if (action === "lamp-on" || action === "lamp-off") {
    const on = action === "lamp-on" ? phase(0.38, 0.55) : 1 - phase(0.38, 0.58);
    const light = mix(accent, "#FFCA67", 0.85);
    const frame = dim(0.75),
      leafInk = mix(primary, ink, 0.29);
    const sky = mix(paper, "#123454", 0.76);
    rect(dim(0.12), 62, 178, 211, 242, 98);
    rect(frame, 75, 191, 185, 225, 88);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(83, 199, 169, 207, 83);
    ctx.clip();
    rect(wash(198, 402, sky, mix(primary, sky, 0.72)), 82, 198, 172, 211);
    oval("#FFE6AA", 174, 255, 28);
    oval(sky, 187, 245, 26);
    for (let i = 0; i < 18; i++)
      oval(
        "#FFFFDE",
        104 + ((i * 49) % 128),
        219 + ((i * 73) % 117),
        (1.2 + (i % 2)) * (0.82 + 0.18 * Math.sin(i + 4 * p)),
      );
    for (let i = 0; i < 11; i++) rect(mix(sky, ink, 0.38), 84 + 16 * i, 333 + ((i * 31) % 48), 18, 97);
    ctx.restore();
    rect(frame, 79, 322, 178, 6);
    rect(frame, 66, 405, 204, 14, 6);
    rect(dim(0.2), 21, 462, 498, 14, 7);
    oval(dim(0.21), 348, 459, 98, 11);
    for (let i = 0; i < 2; i++) {
      rect(i ? primary : frame, 96 - i * 13, 438 - i * 24, 149, 23, 6);
      rect(paper, 108 - i * 13, 443 - i * 24, 137, 13, 3);
    }
    for (let i = -1; i <= 1; i++) {
      const x = 128 + i * 35;
      path(leafInk, 3, 132, 413, x, 361 + Math.abs(i) * 12);
      leaf(x, 363 + Math.abs(i) * 12, i * 0.92 + 0.045 * Math.sin(p * pi), 44, leafInk, paper + "80");
    }
    rect(primary, 105, 385, 52, 38, 15);
    rect(frame, 357, 333, 12, 120);
    rect(frame, 306, 447, 114, 14, 7);
    const pull = phase(0.2, 0.38) - phase(0.4, 0.55);
    path(frame, 2, 418, 327, 419 + 5 * Math.sin(p * 14), 383 + pull * 16);
    oval(primary, 419 + 5 * Math.sin(p * 14), 383 + pull * 16, 6);
    glow(light, 362, 343, 211, on * 0.86);
    ctx.save();
    ctx.globalAlpha = on * 0.45;
    path(light, 0, 295, 331, 432, 331, 490, 460, 238, 460);
    ctx.restore();
    oval(mix(frame, light, on), 363, 324, 31, 27);
    const shade = mix(leafInk, light, on);
    path(shade, 0, 316, 222, 410, 222, 454, 330, 271, 330);
    for (let i = 0; i < 9; i++) path(frame + "38", 2, 319 + i * 11, 225, 281 + i * 20, 329);
    path(frame, 5, 271, 330, 454, 330);
    return;
  }
  if (action === "shadow") {
    // Extend the line through the top of the head to find the shadow tip.
    const t = phase(0.04, 0.95);
    const sx = 190 - 84 * t,
      sy = 186 + 76 * t;
    const foot = 432,
      cx = 247,
      height = 115;
    const length = ((cx - sx) * height) / (foot - height - sy);
    const sun = mix(accent, "#FFAD28", 0.6);
    glow(sun, sx, sy, 136, 0.32);
    oval(sun, sx, sy, 40);
    for (let i = 0; i < 12; i++) {
      const a = (i * pi) / 6;
      path(sun, 4, sx + 52 * Math.cos(a), sy + 52 * Math.sin(a), sx + 63 * Math.cos(a), sy + 63 * Math.sin(a));
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 145, 540, 382);
    ctx.clip();
    const reach = Math.min(330, length);
    path(dim(0.25), 0, cx - 16, foot, cx + reach, foot - 7, cx + reach, foot + 7, cx + 14, foot + 3);
    oval(dim(0.25), cx + reach, foot, 16, 8);
    ctx.setLineDash([6, 8]);
    path(sun, 2, sx, sy, cx + length, foot);
    ctx.restore();
    path(ink, 3, 24, foot, 516, foot);
    path(ink, 5, cx - 17, foot, cx, foot - 35, cx + 17, foot);
    path(ink, 5, cx, foot - 35, cx, foot - 66);
    path(ink, 5, cx - 17, foot - 37, cx, foot - 58, cx + 18, foot - 41);
    oval(ink, cx, foot - 91, 26);
    oval(paper, cx, foot - 91, 22);
    for (const x of [-3, 9]) oval(ink, cx + x, foot - 92, 2.2);
    path(ink, 2, cx - 1, foot - 83, cx + 5, foot - 81, cx + 9, foot - 83);
    path(primary, 7, cx - 9, foot - 65, cx + 11, foot - 65);
    path(
      primary,
      0,
      cx - 7,
      foot - 67,
      cx - 40,
      foot - 60,
      cx - 49,
      foot - 68 + 4 * Math.sin(p * 8),
      cx - 44,
      foot - 52,
      cx - 15,
      foot - 56,
    );
    return;
  }
  if (action === "map") {
    const road = mix(paper, ink, 0.65);
    for (let i = 0; i < 3; i++) {
      const x = 69 + i * 134,
        dy = i % 2 ? -26 : 26;
      path(dim(i === 1 ? 0.14 : 0.05), 0, x, 222 + dy, x + 134, 222 - dy, x + 134, 457 - dy, x, 457 + dy);
      path(road, 3, x, 222 + dy, x + 134, 222 - dy, x + 134, 457 - dy, x, 457 + dy, x, 222 + dy);
    }
    path(road + "6B", 10, 76, 304, 183, 304, 210, 360, 347, 360, 392, 408, 460, 408);
    path(road + "6B", 8, 120, 460, 120, 353, 194, 353, 226, 260, 309, 260);
    const route = [
      [104, 395],
      [152, 395],
      [180, 339],
      [269, 339],
      [302, 278],
      [411, 278],
    ];
    let marker = { x: 104, y: 395 };
    let pos = phase(sequence ? 0.62 : 0.16, 0.94) * (route.length - 1);
    for (let i = 1; i < route.length; i++) {
      const [ax, ay] = route[i - 1],
        [bx, by] = route[i];
      path(road + "6B", 10, ax, ay, bx, by);
      if (pos >= 0) {
        const x = ax + (bx - ax) * Math.min(1, pos),
          y = ay + (by - ay) * Math.min(1, pos);
        path(primary, 7, ax, ay, x, y);
        if (pos <= 1 || i === route.length - 1) {
          marker = { x, y };
          oval(primary, x, y, 11);
          oval(paper, x, y, 5);
        }
      }
      pos--;
    }
    oval(ink, 104, 395, 9);
    oval(paper, 104, 395, 4);
    ctx.save();
    ctx.translate(363, 400);
    ctx.rotate(-1.25 * (1 - phase(sequence ? 0.29 : 0.02, sequence ? 0.58 : 0.36)));
    oval(ink, 0, 0, 41);
    oval(paper, 0, 0, 38);
    path(primary, 0, 0, -31, 11, 0, -11, 0);
    path(ink, 0, 0, 31, 11, 0, -11, 0);
    ctx.restore();
    return marker;
  }
  if (action === "hourglass") {
    const sand = mix(accent, "#F79722", 0.38);
    oval(ink + "20", 270, 492, 112, 13);
    for (const x of [167, 373]) path(ink, 9, x, 214, x, 468);
    for (const y of [195, 462]) rect(primary, 143, y, 254, 25, 10);
    path(ink, 4, 181, 220, 212, 290, 263, 338, 211, 397, 181, 461);
    path(ink, 4, 359, 220, 328, 290, 277, 338, 329, 397, 359, 461);
    const t = phase(0.02, 0.94);
    const h = 92 * Math.sqrt(1 - t),
      mound = 73 * Math.sqrt(t);
    path(sand, 0, 270 - h * 0.75, 332 - h, 270 + h * 0.75, 332 - h, 270, 338);
    path(sand, 0, 187, 457, 270, 457 - mound, 353, 457);
    if (t < 1) path(sand, 3, 270, 330, 270, 457 - mound);
    for (let i = 0; i < 9 && t < 1; i++) oval(sand, 268 + (i % 5), 341 + (112 - mound) * ((i * 0.17 + p * 3) % 1), 2);
    return { x: 270, y: 260 + 134 * t };
  }
  if (action === "price") {
    const a = 0.48 * (1 - phase(0.05, 0.49)) - 0.14 * Math.sin(4 * pi * p) * (1 - p);
    ctx.save();
    ctx.translate(270, 221);
    ctx.rotate(a);
    path(dim(0.5), 5, 0, -66, 0, 45);
    path(primary, 0, 0, 3, 105, 87, 105, 257, -105, 257, -105, 87);
    oval(paper, 0, 51, 15);
    oval(ink, 0, 51, 8);
    for (let i = 0; i < 16; i++) rect(paper, -73 + i * 9, 186, 2 + (i % 4), 36);
    const rw = phase(0.34, 0.8);
    const x = -65 + 130 * rw,
      y = 103 + 47 * rw;
    if (rw > 0) path(accent, 10, -65, 103, x, y);
    if (rw > 0.12) path(accent, 9, x - 28, y + 11, x, y, x - 11, y - 26);
    ctx.restore();
    return;
  }
  if (action === "charge") {
    const plugged = phase(0.06, 0.41);
    const body = dim(0.83);
    rect(body, 174, 184, 192, 262, 28);
    rect(paper, 183, 193, 174, 243, 22);
    rect(body, 242, 199, 56, 9, 4);
    rect(body, 263, 432 + 42 * (1 - plugged), 14, 22, 3);
    rect(primary, 249, 447 + 42 * (1 - plugged), 42, 31, 8);
    path(primary, 8, 270, 474 + 42 * (1 - plugged), 270, 531);
    const spark = phase(0.4, 0.55);
    glow(primary, 270, 315, 118, spark * (0.3 + 0.16 * Math.sin(18 * p)));
    ctx.save();
    ctx.translate(270, 310);
    ctx.scale(spark, spark);
    path(primary, 0, 18, -78, -50, 8, -9, 8, -26, 76, 51, -8, 8, -8);
    ctx.restore();
    return;
  }
  if (action === "sow" || action === "sprout") {
    const growing = action === "sprout";
    const drop = growing ? 1 : sequence ? phase(0.29, 0.55) : phase(0.12, 0.49);
    const cover = growing ? 1 : /กลบ|ฝัง/.test(actionText) ? phase(sequence ? 0.62 : 0.55, 0.9) : 0;
    const grow = growing ? phase(0.21, 0.85) : 0;
    const soil = mix(paper, "#774835", 0.79),
      green = mix(primary, "#17835A", 0.82);
    const sun = mix(accent, "#FFBA44", 0.69);
    oval(sun + "55", 270, 336, 158);

    path(
      soil,
      0,
      68,
      399,
      117,
      384,
      183,
      391,
      222 + 44 * cover,
      390,
      270,
      413 - 26 * cover,
      318 - 44 * cover,
      390,
      390,
      384,
      472,
      396,
      445,
      504,
      95,
      504,
    );
    for (let i = 0; i < 115; i++) {
      const x = 108 + ((i * 79) % 325),
        y = 408 + ((i * 59) % 86);
      oval(i % 2 ? ink + "42" : paper + "69", x, y, 1 + (i % 4), 1 + (i % 3), i);
    }
    const seedY = 245 + 171 * drop * drop;
    if (growing) {
      const root = phase(0.06, 0.42);
      path(paper, 4, 270, 420, 260, 420 + 29 * root, 273, 420 + 49 * root, 268, 420 + 69 * root);
      for (const s of [-1, 1])
        path(
          paper,
          2,
          265,
          420 + 36 * root,
          265 + s * 24 * root,
          420 + 47 * root,
          265 + s * 34 * root,
          420 + 65 * root,
        );
    }
    oval(ink, 270, seedY, 19, 12, 0.71 + drop);
    oval(sun, 270, seedY, 16, 9, 0.71 + drop);
    if (!growing) {
      // The seed remains visible in the soil cross-section. No growth is
      // implied by a planting-only instruction.
      for (const side of [-1, 1])
        for (let i = 0; i < 9; i++) {
          const x = 270 + side * (64 + 5 * i - 62 * cover);
          oval(soil, x, 389 - 19 * Math.sin(pi * cover) + (i % 3) * 4, 3 + (i % 5), 3 + (i % 3));
        }
    } else {
      const tip = 417 - 154 * grow,
        x = 270 + 9 * Math.sin(grow * 2 * pi);
      ctx.beginPath();
      ctx.moveTo(270, 417);
      ctx.bezierCurveTo(298, 417 - 57 * grow, 232, 417 - 88 * grow, x, tip);
      ctx.lineWidth = 8;
      ctx.strokeStyle = green;
      ctx.stroke();
      for (const s of [-1, 1]) {
        const unfurl = phase(s < 0 ? 0.44 : 0.58, s < 0 ? 0.78 : 0.93);
        leaf(
          x,
          tip,
          s * (0.12 + unfurl * 1.01),
          unfurl * (s < 0 ? 106 : 90),
          s < 0 ? green : mix(green, sun, 0.37),
          paper,
        );
      }
      return { x, y: tip };
    }
    return { x: 270, y: seedY };
  }
  if (action === "fold" || action === "fold-unfold") {
    const turn = phase(0.04, sequence ? 0.29 : 0.46) - (action === "fold-unfold" ? phase(0.64, 0.93) : 0);
    const edge = 270 + 166 * Math.cos(pi * turn),
      depth = 28 * Math.sin(pi * turn);
    const fill = mix(paper, "#FFFFFF", 0.57);
    const outline = dim(0.85);
    // Orthographic fold about the crease, including the reverse face and
    // foreshortened cast shadow as the top sheet goes past vertical.
    const face = (color: string, ...points: number[]) => {
      path(color, 0, ...points);
      path(outline, 3, ...points, points[0], points[1]);
    };
    path(ink + "24", 0, 115, 246, Math.max(edge, 270) + 10 + depth, 246, Math.max(edge, 270) + 10, 484, 115, 484);
    face(fill, 104, 233, 270, 233, 270, 469, 104, 469);
    for (let y = 260; y < 460; y += 25) path(dim(0.18), 1.5, 112, y, 269, y);
    for (let i = 0; i < 6; i++) oval(dim(0.27), 120, 264 + i * 33, 4);
    const front = turn < 0.5;
    face(front ? mix(fill, ink, 0.13 * turn) : primary, 270, 233, edge, 233 - depth, edge, 469 - depth, 270, 469);
    if (front) for (let y = 260; y < 460; y += 25) path(dim(0.18), 1.5, 270, y, edge, y - depth);
    for (let y = 240; y < 466; y += 15) path(front ? primary : paper, 3, 270, y, 270, y + 6);
    const press = phase(sequence ? 0.3 : 0.46, 0.62);
    if (press > 0 && turn > 0.7) path(accent, 6, 270, 233, 270, 233 + 236 * press);
    // Follow the moving edge, slide down the crease, then follow the
    // paper back open without snapping the guide back to the top.
    const crease = ease(turn, 0.7, 1);
    return { x: edge + (270 - edge) * crease, y: 233 - depth + 236 * press * (1 - phase(0.64, 0.94)) };
  }
  if (action === "draw") {
    const t = phase(0.07, 0.84),
      angle = t * 2 * pi - pi / 2;
    for (let x = 31; x < 526; x += 24) for (let y = 181; y < 503; y += 24) oval(ink + "20", x, y, 1.5);
    // Pencil tip and ink use one shared parametric trajectory.
    const x = 268 + 119 * Math.cos(angle),
      y = 351 + 119 * Math.sin(angle);
    ctx.beginPath();
    ctx.arc(268, 351, 119, -pi / 2, angle);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.save();
    ctx.translate(x + phase(0.86, 1) * 27, y - phase(0.86, 1) * 15);
    ctx.rotate(0.74 + 0.14 * Math.sin(angle));
    rect(ink, -14, -149, 28, 119, 4);
    rect(accent, -11, -144, 22, 111, 3);
    rect(primary, -11, -146, 22, 21, 4);
    rect(ink, -12, -126, 24, 5);
    path(ink, 0, -14, -32, 0, 0, 14, -32);
    path("#F3C78C", 0, -10, -31, 0, -9, 10, -31);
    path(ink + "55", 3, 3, -119, 3, -35);
    ctx.restore();
    return { x, y };
  }
  if (action === "unbox" || action === "seal") {
    const t = action === "unbox" ? p : 1 - p;
    const inside = mix(paper, "#000000", 0.65);
    const top = mix(primary, paper, 0.32);
    const side = mix(primary, ink, 0.19);
    const back = ease(t, 0.25, 0.83),
      front = ease(t, 0.08, 0.65);
    const x = 271,
      y = 344;
    oval(ink + "1C", 270, 490, 185, 24);
    path(inside, 0, x - 129, y, x, y - 60, x + 129, y, x, y + 60);
    // Lid halves pivot around the far and near rim. The opening remains
    // empty, since the script does not establish what the buyer receives.
    function flap(ax: number, ay: number, dx: number, dy: number, s: number, open: number) {
      const theta = open * pi * 0.87;
      const sx = s * 64.5 * Math.cos(theta),
        sy = s * 30 * Math.cos(theta) - 81 * Math.sin(theta);
      path(mix(top, accent, open * 0.76), 0, ax, ay, ax + dx, ay + dy, ax + dx + sx, ay + dy + sy, ax + sx, ay + sy);
      path(paper + "91", 2, ax + sx, ay + sy, ax + dx + sx, ay + dy + sy);
    }
    path(mix(inside, primary, 0.34), 0, x - 129, y, x, y - 60, x, y + 50);
    path(mix(inside, primary, 0.18), 0, x, y - 60, x + 129, y, x, y + 50);
    flap(x - 129, y, 129, -60, 1, back);
    path(primary, 0, x - 129, y, x, y + 60, x, y + 157, x - 129, y + 96);
    path(side, 0, x, y + 60, x + 129, y, x + 129, y + 96, x, y + 157);
    for (let i = 0; i < 10; i++)
      path(paper + "30", 1, x - 121 + i * 12, y + 6 + i * 5.6, x - 121 + i * 12, y + 94 + i * 5.6);
    path(accent, 0, x + 43, y + 56, x + 101, y + 29, x + 101, y + 68, x + 43, y + 95);
    for (let i = 0; i < 8; i++)
      path(ink + "CC", 1 + (i % 3), x + 52 + i * 6, y + 60 - i * 2.8, x + 52 + i * 6, y + 80 - i * 2.8);
    flap(x, y + 60, 129, -60, -1, front);
    return;
  }
  if (action === "pour") {
    const tilt = phase(0.02, 0.18) - phase(0.73, 0.98);
    const fill = phase(0.28, 0.85);
    const liquid = mix(primary, "#2B9ACE", 0.6);
    oval(ink + "18", 245, 500, 135, 14);
    // Pour from a fixed lip. The leading edge accelerates down to the surface,
    // then the tail catches up after the vessel is upright again.
    const surface = 480 - 117 * fill;
    const streamTop = 231 + Math.pow(phase(0.73, 0.86), 2) * (surface - 230);
    const streamEnd = 231 + Math.pow(phase(0.18, 0.31), 2) * (surface - 230);
    if (streamTop < streamEnd) path(liquid, 10, 247, streamTop, 247, streamEnd);
    ctx.save();
    ctx.translate(247 + 73 * (1 - tilt), 188 + 44 * tilt);
    ctx.rotate(-tilt * 1.58);
    path(ink, 0, 0, 0, 97, 0, 85, 120, 17, 120);
    path(primary, 0, 6, 6, 91, 6, 79, 114, 22, 114);
    path(ink, 7, 95, 15, 118, 17, 120, 76, 88, 81);
    path(paper + "9C", 6, 30, 22, 40, 99);
    ctx.restore();
    const l = 186 - (480 - surface) * 0.14,
      r = 304 + (480 - surface) * 0.14;
    if (fill > 0) {
      path(liquid + "BB", 0, l, surface, r, surface, 304, 484, 186, 484);
      oval(mix(liquid, paper, 0.35), 245, surface, (r - l) / 2, 7);
      for (let i = 0; i < 7; i++) {
        const step = (p * 2.6 + i * 0.37) % 1;
        oval(paper + "AF", 205 + i * 14, surface + step * (480 - surface), fill * (2 + (i % 3)));
      }
    }
    path(ink, 5, 160, 311, 184, 493, 306, 493, 330, 311);
    oval(ink, 245, 311, 87, 11);
    oval(paper, 245, 311, 82, 7);
    if (streamTop < 310 && streamEnd > 310) path(liquid, 10, 247, 298, 247, 320);
    path(ink + "5C", 4, 179, 333, 195, 445);
    return { x: 245, y: surface };
  }
  // Establish a horizon, then move the subject against slower distant
  // silhouettes. Keep sky and ground within the same palette as the clip.
  const ferry = action === "ferry";
  const sun = ferry ? accent : mix(primary, paper, 0.75);
  glow(sun, 360, 280, 255, 0.36);
  oval(sun, 360, 280, 68);
  for (let j = 0; j < 2; j++) {
    ctx.save();
    ctx.translate(-p * (8 + j * 22), 0);
    const fill = dim(0.12 + j * 0.11);
    for (let i = 0; i < 20; i++) {
      const x = i * 33,
        top = 270 + j * 55 + ((i * 73 + j * 11) % 68);
      if (ferry) {
        oval(fill, x, top + 78, 58, 57);
        if (i % 5 === 1) {
          path(fill, 0, x - 53, top + 75, x, top + 21, x + 52, top + 75);
          rect(fill, x - 31, top + 67, 62, 70);
          path(fill, 4, x, top - 11, x, top + 40);
          path(fill, 0, x - 28, top + 43, x, top + 6, x + 28, top + 43);
        }
      } else {
        rect(fill, x, top - 27, 33, 174);
        for (let k = 0; k < 6; k++) rect(paper + "88", x + 6, top - 16 + k * 16, 18, 5);
      }
    }
    ctx.restore();
  }
  rect(wash(407, 531, dim(0.14), paper), 0, 407, 540, 130);
  if (ferry) {
    for (let i = 0; i < 83; i++) {
      const x = (i * 101 + 8 * Math.sin(i + p * 6)) % 540,
        y = 414 + ((i * 43) % 106);
      path(Math.abs(x - 355) < 62 ? accent + "98" : ink + "33", 1.5, x, y, x + (i % 9) * 5, y);
    }
    ctx.save();
    ctx.translate(73 + 384 * p, 426 + 2.5 * Math.sin(p * pi * 4));
    ctx.rotate(0.026 * Math.sin(p * pi * 4));
    for (let i = 0; i < 6; i++) path(ink + "80", 1.8, -88, 8 + i * 2, -132 - 17 * Math.sin(i + p * 6), 9 + i * 3);
    path(ink, 0, -119, -18, -70, -7, 68, -7, 117, -33, 98, -9, 60, 9, -79, 9);
    path(primary, 0, -104, -11, -52, -2, 74, -2, 103, -18, 70, 2, -75, 2);
    path(ink, 3, 0, -7, 0, -157);
    path(ink, 1, -93, -8, 0, -147, 92, -18);
    ctx.beginPath();
    ctx.moveTo(-7, -145);
    ctx.lineTo(-8, -21);
    ctx.quadraticCurveTo(-47, -16, -94, -30);
    ctx.quadraticCurveTo(-69 + 6 * Math.sin(6 * p), -103, -7, -145);
    ctx.fillStyle = accent;
    ctx.fill();
    for (let i = 1; i <= 3; i++) path(paper + "5C", 2, -8, -22 - 30 * i, -91 + i * 17, -30 - 30 * i);
    path(primary, 0, 6, -124, 77, -30, 6, -19);
    path(primary, 0, 2, -157, 38, -157 + 4 * Math.sin(6 * p), 2, -144);
    ctx.restore();
  } else {
    rect(dim(0.56), 0, 424, 540, 9);
    rect(dim(0.28), 0, 441, 540, 3);
    for (let i = 0; i < 5; i++) rect(dim(0.3), 33 + 135 * i, 444, 18, 62);
    ctx.save();
    ctx.translate(-175 + 736 * p, 0);
    for (let k = 0; k < 3; k++) {
      const x = -215 * k;
      for (const wheel of [26, 175]) {
        oval(ink, x + wheel, 413, 11);
        oval(paper, x + wheel, 413, 5);
      }
      rect(ink, x, 316, 209, 92, 15);
      rect(primary, x, 378, 209, 18, 5);
      for (let i = 0; i < 5; i++) rect(paper, x + 9 + i * 39, 331, 30, 32, 5);
      rect(dim(0.65), x + 121, 326, 37, 79, 5);
      rect(paper, x + 127, 333, 24, 30, 3);
      if (k === 0) {
        oval(accent, x + 201, 374, 6);
        glow(accent, x + 201, 374, 31, 0.6);
      }
    }
    ctx.restore();
    for (let j = 0; j < 2; j++) {
      const x = 630 + j * 442 - p * 975;
      rect(dim(0.61), x, 186, 9, 286);
      path(dim(0.61), 4, x - 53, 218, x + 63, 218);
      path(dim(0.61), 3, x, 248, x + 49, 218);
    }
    path(dim(0.6), 2, 0, 211, 540, 211);
    rect(wash(434, 540, paper + "00", paper), 0, 434, 540, 107);
  }
}
