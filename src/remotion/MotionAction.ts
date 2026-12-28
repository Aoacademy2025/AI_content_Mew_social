import { mixFrameColor as mix } from "../lib/motion-frames";
import type { MotionBrandCi } from "../lib/motion-broll-catalog";
import { isFirstLookText } from "../lib/look";
import { mixesPaint } from "../lib/paint-mix";
import { paintPaintMix } from "./paint-mix-art";
import { pictureWords } from "./picture-words";
import { objectSubject, OBJECTS, remindedText, paintObject, type ObjectArt } from "./object-art";
import { previewMotionSubject, paintPreviewMotion } from "./PreviewMotionArt";

type Direction = MotionBrandCi["direction"];

// Outcome-specific illustrations must read the scope of the claim, not just
// find a noun/number. A contrast may deny an unrelated fact; a condition still
// governs both sides of that contrast. Keep other action/subject dispatch intact.
export function assertedVisualClauses(text: string, causalQuestion = false): string[] {
  const why = causalQuestion && /^ทำไม/u.test(text.trim());
  const copy = why ? text.trim().replace(/^ทำไม/u, "").replace(/[?？]$/u, "") : text;
  let conditional = false;
  return copy.split(/แต่(?!ละ)/u).filter(clause => {
    conditional ||= /ถ้า|หาก|สมมุติ|สมมติ/u.test(clause) || (!why && /เมื่อ/u.test(clause));
    return !conditional &&
      !/ไม่|อย่า(?!ง)|ห้าม|ปฏิเสธ|ไร้|แทนที่จะ|อาจ(?!ารย์)|น่าจะ|คงจะ|จะ|ควร|ต้อง|เพื่อ|สำหรับ|ทดลอง|ทดสอบ|เหมือน|เปรียบ|เป้าหมาย|คาดว่า|คาดการณ์|ไหม|หรือ|ทำไม|อย่างไร|เพราะอะไร|[?？]|\b(?:no|not|never|without|don't|if|may|might)\b/iu.test(clause);
  });
}

// Only animate an action stated in the local copy. Names, comparisons and
// ambiguous or negative instructions retain the existing thematic illustration.
export function motionAction(direction: Direction, text: string) {
  const crossing = direction === "archive" && assertedVisualClauses(text).some(clause =>
    /(?:สอง|ทั้งสอง)ฝั่งคลอง.*เชื่อม|เชื่อม.*(?:สอง|ทั้งสอง)ฝั่งคลอง/u.test(clause.replace(/\s/gu, "")),
  );
  // Only the positive prefix describes the zipper. "Without needing to…"
  // qualifies the next step, whereas "เปิดไม่ได้" negates the opening.
  if (
    direction === "product" &&
    /^ซิป(?:ด้านข้าง|หน้า|หลัง)?เปิดได้โดยไม่ต้อง[^?]*$/u.test(text) &&
    !/ไหม|หรือ|ถ้า|ห้าม/.test(text)
  )
    return "unzip";
  if (/แทนที่จะ|ไม่|อย่า(?!ง)|ห้าม|ยังไม่ได้|ปฏิเสธ|ไร้|ถ้า|หรือ|ไหม|หรือเปล่า|\?|\b(no|not|never|without|don't)\b/i.test(text))
    return crossing ? "cross-canal" : undefined;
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
    if (/(?:ตั้งเวลา|จับเวลา).*จด.*(?:เล่า|บอก|อธิบาย)/.test(phrase)) return "observe-share";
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
    if (/(?:ลอง)?จับแก้ว(?!ตา|หู|มังกร)/.test(phrase)) return "hold-glass";
    if (/ขาตั้ง(?:ปรับ|ยืด)|ยืดขาตั้ง/.test(phrase)) return "raise-stand";
    if (/เปิดฝา(?:ขวด|แก้ว|ด้วย|ออก|$)/.test(phrase)) return "lift-lid";
    if (/รูดซิปเปิด|เปิดซิป/.test(phrase)) return "unzip";
    if (/ชาร์จ(?:แบต|ไฟ|เต็ม|โทรศัพท์)/.test(phrase)) return "charge";
    if (/ราคา(?:เดิม)?[\d,.]+บาท(?:ลด)?เหลือ[\d,.]+บาท/.test(phrase)) return "price";
  }
  if (direction === "editorial") {
    if (/(?:เปิด|เริ่ม)(?:ลงทะเบียน|รับสมัคร|งาน).*อีก[0-9๐-๙]+(?:นาที|วินาที|ชั่วโมง)/.test(phrase)) return "countdown";
    if (/(?<!เ)ปิดสะพาน(?!ฟัน|จมูก)/.test(phrase)) return "close-bridge";
    if (/เปลี่ยนชานชาลา/.test(phrase)) return "platform-change";
  }
  if (direction === "archive" && /ทางเกวียน.*(?:สู่|เป็น)ถนน/.test(phrase)) return "cart-road";
  if (crossing) return "cross-canal";
  if (direction === "archive" && /แม่น้ำเปลี่ยน(?:ทาง|เส้นทาง|ทิศทาง)(?:ชุมชน|ชาวบ้าน)(?:จึง)?ย้าย(?:เรือน|บ้าน).*ฝั่งใหม่/.test(phrase))
    return "river-shift";
  if (direction === "editorial" && /รถไฟ(?:ฟ้า)?(?:วิ่ง|เคลื่อน|ออกจาก|แล่น|ผ่าน)|ขบวนรถไฟ(?:วิ่ง|ออก|แล่น)/.test(phrase))
    return "rail";
  if (direction === "archive" && /เปิดประตูเมือง|ประตูเมืองเปิด/.test(phrase)) return "open-gate";
  if (direction === "archive" && /เรือ(?:ข้าม|แล่น|ล่อง|พาย|ผ่าน|ออก|พา)|(?:ล่อง|พาย|นั่ง)เรือ/.test(phrase)) return "ferry";
}

// A subject can be shown without asserting a result. In particular, a
// question about drawing with string can show the tools without completing
// a circle, and the clause after "แต่ไม่มี" must not add an accessory.
export function motionSubject(direction: Direction, text: string, context: readonly string[] = []) {
  const firstLook = isFirstLookText();
  if (!firstLook && (direction === "editorial" || direction === "product")) {
    const object = objectSubject(text);
    if (object) return object;
    if (/(?<!เ)ปิด(?:สวิตช์)?(?:ไฟ(?!ล์|ฟ้า|รถ|ฉาย|แดง|เขียว|เลี้ยว|ท้าย|ไหม้)|โคมไฟ)|ดับไฟก่อนนอน/u.test(remindedText(text))) return "lamp-off";
  }
  const preview = previewMotionSubject(direction, text, context);
  if (preview) return preview;
  const noun = text.split(/ไม่|อย่า(?!ง)|ห้าม|แทนที่จะ|ยกเว้น|ปราศจาก|ไร้|\b(?:no|not|without|never)\b/i)[0];
  if (direction === "illustrated") {
    if (/(?:ฝูง|รัง|ตัว)มด|(?<![หส])มด(?:แดง|ดำ|งาน|เดิน|ขน|ไต่)/.test(noun)) return "ants";
    if (/วงกลม/.test(noun) && /เชือก|ด้าย/.test(noun)) return "string";
    if (/กระดาษ/.test(noun) && /เป็นลอน|ลูกฟูก|จีบ/.test(noun)) return "pleats";
    if (firstLook ? /จานสี|ผสมสี|สี.{0,12}ผสม/.test(noun) : mixesPaint(text, context.filter(copy => copy !== text))) return "palette";
    if (/ตั้งเวลา|จับเวลา|นาฬิกาจับ/.test(noun)) return "timer";
  }
  if ((direction === "product" || direction === "editorial") && /แผ่นกรอง|ไส้กรอง/.test(noun)) return "filter";
  if (direction === "product") {
    if (/สายชาร์จ|สายยูเอสบี|สาย\s*usb/i.test(noun)) return "cable";
    if (/ปากกา/.test(noun)) return "pen";
    if (/ขาตั้ง/.test(noun)) return "stand";
    if (/รูดซิป|เปิดซิป|ซิป(?:กระเป๋า|ด้าน|หน้า|หลัง|เสื้อ)/.test(noun)) return "zip";
    if (/ฝาขวด|ฝาแก้ว|เปิดฝา(?!ก|กล่อง|ตู้|เครื่อง|รถ|ประตู)/.test(noun)) return "lid";
  }
  if (direction === "archive") {
    if (/บันทึก|หนังสือ|สมุด|เอกสาร|จดหมาย/.test(firstLook ? noun : pictureWords(noun))) return "book";
    if (/แพไม้|แพล่อง|แพไผ่/.test(noun)) return "raft";
    if (/ประตูเมือง|กำแพงเมือง/.test(noun)) return "gate";
    if (/เตาเผา|ช่างปั้น|เครื่องปั้น/.test(noun)) return "pottery";
    if (/ทางเกวียน|ถนน|เส้นทางบก/.test(noun)) return "road";
    if (/เรือน|หมู่บ้าน|ชุมชน/.test(noun) && /คลอง|น้ำ|ฝั่ง/.test(noun)) return "village";
  }
  if (direction === "editorial" || direction === "archive") {
    // A place to walk through, not the stock or oil market.
    if (firstLook ? /ตลาด(?:น้ำ|เช้า|เย็น|เก่า|ริม|นัด|สด)/.test(noun) : /ตลาด(?:\s?ริม|น้ำ(?!มัน|ตาล|ดื่ม|แข็ง)|เช้า|เย็น|เก่า|นัด|สด)|(?:ไป|เดิน|แวะ|จาก|ถึง|เที่ยว|ผ่าน)ตลาด(?=\s|$)/.test(noun)
      && !/หุ้น|ดัชนี|ลงทุน|การตลาด/.test(noun)) return "market";
    if (/สะพาน(?!ฟัน|จมูก)/.test(noun)) return "bridge";
    if (/ริมคลอง|เลียบคลอง|ฝั่งคลอง/.test(noun)) return "canal";
  }
  if (direction === "editorial") {
    if (/รถไฟ|ชานชาลา/.test(noun)) return "platform";
    if (/รถเมล์|รถโดยสาร|รถประจำทาง|รถรอบ/.test(noun)) return "bus";
    if (/ห้องสมุด|ห้องอ่านหนังสือ/.test(noun)) return "library";
    if (/รับบริจาค(?!เลือด|โลหิต|อวัยวะ)/.test(noun)) return "donation";
    if (/พื้นที่สีเขียว|สวนสาธารณะ/.test(noun)) return "park";
  }
}

type Action = NonNullable<ReturnType<typeof motionAction> | ReturnType<typeof motionSubject>>;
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
  const subjectText = actionText.split(/ไม่|อย่า(?!ง)|ห้าม|แทนที่จะ|ยกเว้น|ปราศจาก|ไร้|\b(?:no|not|without|never)\b/i)[0];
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
  if (action === "palette" && !isFirstLookText()) return paintPaintMix(ctx, [{ text: actionText, before: [], after: [], seconds: 5 }], p, colors, { x: 270, y: 345, scale: 0.95, sum: null });
  if (action in OBJECTS) {
    paintObject(ctx, action as ObjectArt, p, colors);
    return;
  }
  if (action === "park-bank" || action === "ac-checklist" || action === "ac-model" || action === "filter-photo"
    || action === "ac-onset" || action === "cake-market" || action === "cake-pour" || action === "cake-crisp"
    || action === "cake-serve" || action === "storefront" || action === "store-top" || action === "store-categories"
    || action === "station-walk" || action === "departure-checklist" || action === "weather-question"
    || action === "bus-schedule" || action === "umbrella") {
    paintPreviewMotion(ctx, action, p, colors);
    return;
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
  if (action === "hourglass" || action === "countdown") {
    const sand = mix(accent, "#F79722", 0.38);
    oval(ink + "20", 270, 492, 112, 13);
    for (const x of [167, 373]) path(ink, 9, x, 214, x, 468);
    for (const y of [195, 462]) rect(primary, 143, y, 254, 25, 10);
    path(ink, 4, 181, 220, 212, 290, 263, 338, 211, 397, 181, 461);
    path(ink, 4, 359, 220, 328, 290, 277, 338, 329, 397, 359, 461);
    // A relative wait has no wall-clock start and must not expire in one
    // short insert. The caption retains the actual duration and unit.
    const t = action === "countdown" ? .04 + .025 * p : phase(0.02, 0.94);
    const h = 92 * Math.sqrt(1 - t),
      mound = 73 * Math.sqrt(t);
    path(sand, 0, 270 - h * 0.75, 332 - h, 270 + h * 0.75, 332 - h, 270, 338);
    path(sand, 0, 187, 457, 270, 457 - mound, 353, 457);
    if (t < 1) path(sand, 3, 270, 330, 270, 457 - mound);
    for (let i = 0; i < 9 && t < 1; i++) oval(sand, 268 + (i % 5), 341 + (112 - mound) * ((i * 0.17 + p * 3) % 1), 2);
    return { x: 270, y: 260 + 134 * t };
  }
  if (action === "book") {
    const aged = /(?:เก่า|โบราณ|ผ่าน.*ปี|หายไป.*ปี|นาน.*ปี)/.test(subjectText);
    const count = Number(subjectText.match(/(?:มี|จำนวน)?\s*(\d+)\s*หน้า/)?.[1]);
    const turns = Number.isInteger(count) && count > 1 && count <= 12 ? count - 1 : 1;
    const position = phase(.16, .87) * turns;
    const page = Math.min(turns - 1, Math.floor(position));
    const turn = ease(position - page, .16, .8);
    const stock = aged ? mix("#FFF5DE", "#C69A56", .35) : mix("#FFF5DE", accent, .12);
    glow(accent, 270, 355, 233, .2);
    path(ink + "25", 0, 80, 278, 270, 291, 461, 268, 461, 474, 270, 505, 80, 475);
    path(primary, 0, 77, 252, 270, 277, 463, 252, 463, 465, 270, 493, 77, 465);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(270, 0);
      ctx.scale(side, 1);
      path(stock, 0, 0, 283, 179, 260, 179, 451, 0, 479);
      for (let i = 0; i < 3; i++) path(dim(.38), 1.5, 0, 480 + i * 3, 180, 452 + i * 3);
      if (aged) {
        // Irregular foxing and worn corners imply age, never an invented date.
        for (let i = 0; i < 37; i++) oval("#8A542C45", 12 + (i * 43) % 161, 289 + (i * 31) % 154, 1 + i % 4);
        path(paper, 0, 164, 262, 179, 260, 179, 280);
        path(dim(.46), 2, 167, 265, 163, 281, 176, 290);
      }
      ctx.restore();
    }
    const edge = 270 + 179 * Math.cos(pi * turn), lift = 32 * Math.sin(pi * turn);
    path(dim(.25), 0, 270, 283, edge + 13 * Math.sin(pi * turn), 260, edge + 12, 455, 270, 479);
    path(stock, 0, 270, 283, edge, 260 - lift, edge, 451 - lift, 270, 479);
    path(dim(.6), 2, 270, 283, edge, 260 - lift, edge, 451 - lift, 270, 479);
    if (aged) {
      for (let i = 0; i < 20; i++) {
        const u = .12 + ((i * 23) % 81) / 100;
        oval("#8A542C50", 270 + (edge - 270) * u, 300 + (i * 37) % 128 - lift * u, 1 + i % 3);
      }
      path(paper, 0, edge, 451 - lift, edge + (270 - edge) * .12, 453 - lift, edge, 433 - lift);
    }
    path(ink + "70", 3, 270, 283, 270, 479);
    return;
  }
  if (action === "observe-share") {
    // Keep the three objects in place and pass emphasis from timing to
    // writing to speaking. No invented observations or speech transcript.
    const active = p < .32 ? 0 : p < .66 ? 1 : 2;
    for (let step = 0; step < 3; step++) {
      ctx.save();
      ctx.translate(115 + step * 157, 352);
      ctx.globalAlpha *= step === active ? 1 : .26;
      if (step === 0) {
        oval(ink, 0, 0, 63); oval(paper, 0, 0, 57);
        rect(ink, -8, -79, 16, 17, 3); rect(primary, -22, -89, 44, 13, 4);
        const angle = -pi / 2 + phase(.03, .29) * 1.4;
        path(primary, 6, 0, 0, 44 * Math.cos(angle), 44 * Math.sin(angle));
        oval(ink, 0, 0, 6);
      } else if (step === 1) {
        rect(ink, -55, -76, 110, 150, 7); rect(paper, -48, -69, 96, 136, 3);
        for (let i = 0; i < 5; i++) path(dim(.25), 2, -36, -36 + i * 20, 36, -36 + i * 20);
        const t = phase(.35, .62);
        path(primary, 4, -33, -35, -33 + 60 * t, -35);
        path(ink, 9, -33 + 60 * t, -35, -9 + 60 * t, -91);
        for (let i = 0; i < 5; i++) path(ink, 4, -60, -55 + i * 28, -43, -55 + i * 28);
      } else {
        for (const x of [-37, 37]) {
          oval(ink, x, 18, 16); oval(primary, x, 68, 26, 31);
        }
        const talk = phase(.68, .8);
        ctx.globalAlpha *= talk;
        rect(paper, -58, -75, 116, 61, 19);
        path(ink, 3, -43, -75, 43, -75, 58, -60, 58, -30, 43, -14, -17, -14, -32, 0, -32, -14, -43, -14, -58, -30, -58, -60, -43, -75);
        for (let i = 0; i < 3; i++) oval(primary, -23 + i * 23, -44, 4 + 1.5 * Math.sin(p * 12 - i));
      }
      ctx.restore();
    }
    return;
  }
  if (action === "river-shift") {
    // The two bends share their endpoints. Keep a faint trace of the old bed
    // while the village reappears on dry land beside the new channel.
    const shift = phase(.09, .42);
    const water = mix("#327B94", ink, .18);
    const channel = (bend: number, color: string, width: number) => {
      ctx.beginPath();
      ctx.moveTo(269, 175);
      ctx.bezierCurveTo(201 + bend, 245, 175 + bend, 288, 215 + bend, 355);
      ctx.bezierCurveTo(264 + bend, 433, 242 + bend, 454, 269, 523);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    ctx.save();
    ctx.lineCap = "round";
    channel(0, dim(.16), 43);
    ctx.setLineDash([8, 9]);
    channel(0, dim(.45), 3);
    ctx.setLineDash([]);
    channel(174 * shift, dim(.55), 56);
    channel(174 * shift, water, 50);
    ctx.setLineDash([27, 19]);
    ctx.lineDashOffset = -126 * p;
    channel(174 * shift, "#FFFFFF99", 3);
    ctx.restore();
    for (let i = 0; i < 3; i++) {
      const move = phase(.5 + .09 * i, .73 + .09 * i);
      for (const relocated of [false, true]) {
        const x = [113, 126, 154][i] + (relocated ? 151 : 0);
        const y = 263 + 83 * i;
        ctx.save();
        ctx.globalAlpha *= relocated ? move : 1 - move;
        oval(ink + "30", x, y + 23, 38, 7);
        rect(ink, x - 26, y - 9, 52, 33, 2);
        rect(paper, x - 23, y - 7, 46, 28);
        rect(ink, x - 7, y + 3, 14, 19);
        path(ink, 0, x - 36, y - 6, x, y - 35, x + 36, y - 6);
        path(primary, 0, x - 25, y - 10, x, y - 30, x + 25, y - 10);
        ctx.restore();
      }
    }
    return;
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
      // Draw the covering earth in front of the seed, progressively closing
      // the hole. A planting-only instruction never sprouts a new plant.
      if (cover > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(239, 393, 62 * cover, 48);
        ctx.clip();
        path(soil, 0, 236, 393, 270, 387, 304, 393, 304, 443, 236, 443);
        for (let i = 0; i < 15; i++) oval(i % 2 ? ink + "42" : paper + "69", 242 + (i * 17) % 56, 399 + (i * 13) % 36, 1 + i % 2);
        ctx.restore();
      }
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
    const front = turn < 0.5;
    face(front ? mix(fill, ink, 0.13 * turn) : mix(fill, "#B1C7E4", .35), 270, 233, edge, 233 - depth, edge, 469 - depth, 270, 469);
    const press = phase(sequence ? 0.3 : 0.46, 0.62);
    if (press > 0) {
      const base = 233 + 236 * press;
      path(primary, 5, 270, 233, 270, base);
      if (front) {
        path(ink + "26", 0, 273, 233, 289, 243, 273, base);
        path("#FFFFFF", 4, 266, 236, 266, base - 2);
      } else if (press < 1) oval(accent, 270, base, 12);
    }
    // Follow the moving edge, slide down the crease, then follow the
    // paper back open without snapping the guide back to the top.
    const crease = ease(turn, 0.7, 1);
    return { x: edge + (270 - edge) * crease, y: 233 - depth + 236 * press * (1 - phase(0.64, 0.94)) };
  }
  if (action === "ants") {
    const y = (x: number) => 390 - 25 * Math.sin(x / 65);
    for (let x = 28; x < 517; x += 9) oval(ink + "55", x, y(x) + 9, 1.6);
    for (let i = 0; i < 3; ++i) {
      const x = 75 + 135 * i + 113 * p;
      ctx.save();
      ctx.translate(x, y(x));
      ctx.rotate(Math.atan((-25 / 65) * Math.cos(x / 65)));
      const swing = Math.sin(14 * pi * p + (i * pi) / 2);
      for (const side of [-1, 1])
        for (let j = -1; j <= 1; ++j) {
          const t = side * (j === 0 ? -1 : 1) * swing;
          path(ink, 3, j * 8, -19, j * 19 + side * 4, -12, j * 28 + 7 * t, 2 - 6 * Math.max(0, t));
        }
      oval(ink, -26, -24, 18, 12, 0.3);
      oval(primary, -29, -28, 7, 3, 0.3);
      oval(ink, 0, -21, 10, 9);
      oval(ink, 20, -27, 13);
      oval(paper, 25, -30, 3);
      path(ink, 2, 18, -37, 16, -48, 10, -51, 18, -37, 26, -48, 33, -48);
      if (i === 2) leaf(31, -20, 0.49 + 0.08 * swing, 78, accent, ink);
      ctx.restore();
    }
    return { x: 210 + 113 * p, y: y(210 + 113 * p) - 25 };
  }
  if (action === "palette") {
    const t = phase(0.22, 0.83),
      angle = 4 * pi * t;
    oval(ink, 274, 365, 189, 125, -0.2);
    oval(mix(paper, accent, 0.16), 270, 357, 184, 120, -0.2);
    oval(paper, 151, 399, 26, 20, -0.45);
    for (const [x, y, color] of [
      [200, 308, primary],
      [286, 281, accent],
    ] as const) {
      oval(color, x, y, 34, 25, -0.4);
      oval(paper + "98", x - 8, y - 9, 11, 4, -0.4);
    }
    const x = 318 + 40 * Math.cos(angle),
      y = 379 + 18 * Math.sin(angle);
    oval(primary, 299, 379, 43, 31, -.14);
    oval(accent, 342, 379, 36, 29, -.14);
    // The mixed trail starts at the bristles, then accumulates along exactly
    // the same stirring path. It is not a disconnected colour swatch.
    const mixed = mix(primary, accent, .5);
    for (let i = 0; t > 0 && i <= Math.floor(t * 80); i++) {
      const a = 4 * pi * i / 80;
      oval(mixed, 318 + 40 * Math.cos(a), 379 + 18 * Math.sin(a), 13 + t * 5, 12 + t * 5);
    }
    if (t > .4) {
      ctx.save(); ctx.globalAlpha *= phase(.46, .78);
      oval(mixed, 318, 379, 40, 23); ctx.restore();
    }
    path(ink, 21, x, y, x + 93, y - 189);
    path(primary, 13, x + 21, y - 43, x + 93, y - 189);
    path(paper, 13, x + 11, y - 22, x + 23, y - 47);
    oval(t > 0 ? mixed : accent, x, y, 10, 19, 0.47);
    return { x, y };
  }
  if (action === "pleats") {
    const supportsLoad = assertedVisualClauses(actionText, true).some(clause =>
      /(?:รับ|รองรับ)(?:น้ำหนัก|แรง|ของ)/u.test(clause) &&
      (/กระดาษ|เป็นลอน|ลูกฟูก|จีบ/u.test(clause) || /^\s*(?:รับ|รองรับ)/u.test(clause)),
    );
    if (supportsLoad) {
      const load = phase(.18, .48), sag = 33 * load;
      for (const [i, x] of [153, 379].entries()) {
        const base = 378;
        for (const side of [-1, 1]) {
          rect(dim(.48), x + side * 80 - 10, base + 6, 20, 98, 3);
          rect(ink, x + side * 80 - 18, base, 36, 9, 2);
        }
        if (i === 0) {
          ctx.beginPath(); ctx.moveTo(x - 87, base);
          ctx.quadraticCurveTo(x, base + sag * 2, x + 87, base);
          ctx.lineTo(x + 87, base - 7);
          ctx.quadraticCurveTo(x, base - 7 + sag * 2, x - 87, base - 7);
          ctx.closePath(); ctx.fillStyle = paper; ctx.fill();
          ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.stroke();
        } else {
          for (let j = 0; j < 8; j++) {
            const dx = x - 88 + j * 22, y = base - (j % 2) * 23;
            const end = base - ((j + 1) % 2) * 23;
            path(mix(paper, primary, j % 2 ? .4 : .1), 0, dx, y, dx + 22, end, dx + 22, end - 43, dx, y - 43);
            path(ink, 3, dx, y, dx + 22, end, dx + 22, end - 43, dx, y - 43);
          }
        }
        const contact = i === 0 ? base + sag - 7 : base - 66;
        const y = 245 + (contact - 32 - 245) * load;
        // Identical blocks, with no invented mass or pass/fail marking.
        rect(primary, x - 19, y, 38, 32);
        path(ink, 2, x - 19, y, x + 19, y, x + 19, y + 32, x - 19, y + 32, x - 19, y);
      }
      return;
    }
    const fold = phase(0.1, 0.85);
    for (let i = 0; i < 10; i++) {
      const dx = 39 - 10 * fold,
        x = 270 + (i - 5) * dx;
      const y = 426 - (i % 2) * 56 * fold,
        end = 426 - ((i + 1) % 2) * 56 * fold;
      path(
        mix(paper, primary, i % 2 ? 0.21 + 0.62 * fold : 0.13),
        0,
        x,
        y,
        x + dx,
        end,
        x + dx + 35,
        end - 132,
        x + 35,
        y - 132,
      );
      path(ink, 3, x + 35, y - 132, x, y, x + dx, end);
      path(ink, 2, x + 35, y - 132, x + dx + 35, end - 132, x + dx, end);
    }
    return { x: 270, y: 426 - 56 * fold };
  }
  if (action === "timer") {
    const a = -pi / 2 + 1.7 * p;
    rect(ink, 259, 197, 22, 40, 4);
    rect(primary, 239, 185, 62, 28, 7);
    oval(ink, 270, 365, 140);
    oval(paper, 270, 365, 131);
    for (let i = 0; i < 60; i++) {
      const b = (pi * i) / 30,
        r = i % 5 ? 117 : 104;
      path(
        ink,
        i % 5 ? 2 : 5,
        270 + r * Math.cos(b),
        365 + r * Math.sin(b),
        270 + 123 * Math.cos(b),
        365 + 123 * Math.sin(b),
      );
    }
    const x = 270 + 99 * Math.cos(a),
      y = 365 + 99 * Math.sin(a);
    path(primary, 8, 270, 365, x, y);
    oval(ink, 270, 365, 12);
    return { x, y };
  }

  if (action === "draw" || action === "string") {
    const trace = action === "string" && /^(?:เรา)?(?:วาด|เขียน)(?:รูป)?วงกลมด้วย(?:เชือก|ด้าย)ได้ไหม[?？]?$/u.test(actionText.trim());
    const t = phase(0.07, 0.84),
      angle = trace ? t * 1.7 * pi - pi / 2 : action === "string" ? -0.35 + 0.45 * t : t * 2 * pi - pi / 2;
    for (let x = 31; x < 526; x += 24) for (let y = 181; y < 503; y += 24) oval(ink + "20", x, y, 1.5);
    // Pencil tip and ink use one shared parametric trajectory.
    const x = 268 + 119 * Math.cos(angle),
      y = 351 + 119 * Math.sin(angle);
    if (action === "draw" || trace) {
      ctx.beginPath();
      ctx.arc(268, 351, 119, -pi / 2, angle);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 6;
      ctx.stroke();
    }
    if (action === "string") {
      path(primary, 5, 268, 351, x, y);
      oval(ink, 268, 351, 11);
      oval(accent, 268, 351, 6);
    }
    ctx.save();
    const lift = action === "draw" ? phase(0.86, 1) : 0;
    ctx.translate(x + lift * 27, y - lift * 15);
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
  if (
    [
      "hold-glass",
      "raise-stand",
      "unzip",
      "lift-lid",
      "cable",
      "filter",
      "stand",
      "pen",
      "lid",
      "zip",
      "pottery",
      "donation",
      "library",
    ].includes(action)
  ) {
    const t = phase(0.08, 0.78);
    // Keep object studies in a stable three-quarter view. A travelling
    // highlight or gentle camera push is safe even for conditional copy.
    ctx.translate(270, 350);
    const camera = action === "raise-stand" ? 1 : .93 + .07 * t;
    ctx.scale(camera, camera);
    glow(primary, 0, -5, 206, 0.17);
    oval(ink + "1A", 0, 141, 141, 10);
    const enamel = wash(-120, 124, mix(ink, primary, 0.3), primary);
    // Coordinates are relative to the point of contact. The wrist follows the
    // same trajectory as the object, then the thumb rolls onto the front edge.
    function grip(x: number, y: number, scale: number, angle: number, closed: number) {
      const skin = mix("#F9C79C", accent, 0.11),
        shade = mix(skin, paper, 0.31);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.scale(scale, scale);
      const gap = 20 * (1 - closed);
      // Sleeve, wrist and palm.
      path(shade, 0, 68, -36, 172, -20, 172, 49, 67, 37);
      path(skin, 0, 61, -37, 162, -21, 151, 34, 68, 34);
      rect(mix(primary, paper, 0.43), 132, -32, 74, 89, 10);
      rect(primary, 124, -34, 23, 93, 6);
      oval(ink, 136, 37, 4);
      oval(shade, 72, 3, 57, 44, 0.18);
      oval(skin, 74, -2, 55, 42, 0.18);
      // Hook the index finger behind the edge. Keep the remaining fingers
      // folded toward the palm, reducing their reach toward the little finger.
      path(shade, 28, 86, -22, 44, -45 - gap, 12, -36 - gap, 1, -16 - gap);
      path(skin, 23, 86, -25, 44, -47 - gap, 12, -38 - gap, 1, -18 - gap);
      for (let j = 0; j < 3; j++) {
        const fy = j * 19,
          fx = 35 + 7 * j + gap;
        path(shade, 21, 93, fy - 7, fx + 6, fy - 11, fx, fy);
        path(skin, 17, 93, fy - 10, fx + 6, fy - 14, fx, fy - 3);
      }
      path(shade, 32, 78, 7, 43, 18, 6, 14 + gap);
      path(skin, 27, 77, 3, 43, 14, 6, 10 + gap);
      oval(mix(skin, ink, 0.38), 10, 9 + gap, 10, 7, 0.17);
      ctx.restore();
    }
    if (action === "hold-glass") {
      const close = phase(0.11, 0.38),
        lift = phase(0.39, 0.77);
      const handX = 61 + 47 * (1 - close);
      oval(ink + "22", 0, 147, 87 - lift * 18, 8);
      ctx.translate(-18 * lift, 18 - 52 * lift);
      ctx.rotate(-0.065 * lift);
      path(ink + "40", 0, -86, -95, 86, -95, 62, 112, -62, 112);
      path(ink, 6, -86, -95, -62, 112, 62, 112, 86, -95);
      oval(ink, 0, -95, 89, 16);
      oval(paper, 0, -95, 82, 11);
      path(accent + "95", 0, -71, -12 + 6 * lift, 72, -12 - 6 * lift, 58, 104, -58, 104);
      path(ink + "B0", 6, -64, -70, -48, 70);
      grip(handX, 1, 0.78, -0.12, close);
      if (/เปียก/.test(actionText))
        for (let j = 0; j < 3; j++) {
          const x = handX + 26 + j * 20,
            y = 36 + ((p * 77 + j * 19) % 63);
          oval(ink + "BE", x, y, 4, 6);
          path(ink + "BE", 0, x - 4, y, x, y - 12, x + 4, y);
        }
      return;
    }

    if (action === "cable") {
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(0, i * 19, 122, 66, -0.32, 0, 2 * pi);
        ctx.lineWidth = 14;
        ctx.strokeStyle = i === 2 ? ink : dim(0.46 + i * 0.22);
        ctx.stroke();
      }
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.rotate(-0.43);
        ctx.scale(side, side);
        path(ink, 12, 96, 59, 133, 40, 145, 11, 145, -46);
        rect(primary, 124, -98, 42, 68, 9);
        rect(ink, 130, -120, 30, 25, 5);
        rect(paper, 136, -116, 18, 5, 2);
        rect(accent, 129, -82 + t * 27, 32, 4, 2);
        ctx.restore();
      }
    } else if (action === "filter") {
      // Only duplicate the panel if the script specifies a pair.
      const pair = /แผ่นกรอง[^0-9๐-๙\s]*\s*(?:2|๒|สอง)\s*(?:ชิ้น|แผ่น|อัน)/.test(actionText);
      for (let i = pair ? 1 : 0; i >= 0; i--) {
        ctx.save();
        ctx.translate(pair ? (i ? 1 : -1) * (41 + 39 * t) : 0, i ? -21 : 11);
        ctx.rotate(i ? 0.17 : -0.1);
        rect(i ? dim(0.5) : primary, -96, -121, 192, 242, 10);
        rect(paper, -85, -108, 170, 216, 5);
        for (let j = 0; j < 14; j++) rect(dim(0.62 + 0.22 * Math.sin(j * 0.41 - 4 * p)), -82 + j * 12, -104, 8, 208);
        ctx.restore();
      }
    } else if (action === "stand" || action === "raise-stand") {
      const levels = Number(actionText.match(/(\d+)\s*ระดับ/)?.[1]);
      let height = t;
      if (Number.isInteger(levels) && levels > 1 && levels <= 12) {
        // Most of each beat is a held detent; only its final quarter moves.
        const pos = Math.min(levels - 1, p * levels);
        const level = Math.floor(pos);
        height = (level + ease(pos - level, .72, 1)) / (levels - 1);
      }
      const top = -41 - 70 * (action === "raise-stand" ? height : 0);
      rect(dim(0.6), -19, top + 34, 38, 142 - top - 34, 7);
      rect(ink, -25, 24, 50, 101, 4);
      rect(enamel, -112, 111, 224, 28, 14);
      ctx.translate(0, top);
      ctx.rotate(-0.17);
      rect(primary, -97, -33, 194, 136, 17);
      rect(paper, -85, -21, 170, 109, 13);
      oval(ink, 0, 35, 19);
      oval(primary, 0, 35, 11);
      for (const x of [-74, 54]) rect(ink, x, 66, 23, 42, 7);
    } else if (action === "pen") {
      ctx.rotate(0.71 - 0.14 * t);
      rect(ink, -21, -152, 42, 265, 17);
      rect(enamel, -17, -147, 34, 243, 12);
      rect(accent, -19, -113, 38, 9, 3);
      path(ink, 7, 8, -108, 24, -100, 24, -31);
      for (let j = 0; j < 5; j++) rect(paper + "70", -18, 43 + 10 * j, 36, 3);
      path(ink, 0, -19, 97, 19, 97, 0, 156);
      path(accent, 0, -13, 100, 13, 100, 0, 136);
      rect(ink + "BC", -12, -94, 4, 64 + 51 * t, 2);
    } else if (action === "lid" || action === "lift-lid") {
      rect(enamel, -89, -54, 178, 173, 22);
      oval(ink, 0, -50, 88, 21);
      oval(paper, 0, -50, 71, 13);
      oval(primary, 0, 106, 86, 19);
      const lift = action === "lift-lid" ? phase(0.35, 0.84) : 0;
      ctx.translate(0, -79 - 55 * lift);
      ctx.rotate(-0.12 * lift);
      rect(ink, -95, -14, 190, 43, 8);
      oval(ink, 0, 22, 95, 19);
      oval(accent, 0, -11, 95, 21);
      for (let j = -7; j <= 7; j++) rect(paper + "88", j * 12, 12 - j * j * 0.2, 4, 20, 2);
      if (action === "lift-lid") {
        const close = phase(0.05, 0.32);
        grip(41 + 48 * (1 - close), -15, 0.76, -0.32, close);
      }
    } else if (action === "zip" || action === "unzip") {
      if (/ซิปด้านข้าง/.test(actionText)) {
        const open = action === "unzip" ? phase(.28, .83) : 0;
        // Front panel, handle and a separate right side establish the bag's
        // volume. Only the side gusset opens; contents remain in the bag.
        rect(enamel, -144, -106, 223, 230, 24);
        path(dim(.74), 0, 79, -106, 162, -76, 162, 105, 79, 124);
        path(ink, 10, -85, -104, -75, -145, 8, -145, 22, -104);
        rect(dim(.48), -123, 23, 178, 78, 12);
        path(paper + "55", 3, -111, 34, 42, 34);
        const pullY = -62 + 151 * open;
        path(mix(paper, "#000000", .7), 0, 113, -65, 113 + 37 * open, -52, 119, pullY, 100, pullY, 87, -57);
        if (open > .35) {
          path(accent, 0, 105, -44, 129, -35, 121, 12, 102, 8);
          path(paper, 4, 107, -32, 125, -26);
        }
        for (let j = 0; j < 14; j++) {
          const y = -64 + j * 12, spread = Math.max(0, (pullY - y) / 151) * 26;
          for (const side of [-1, 1]) rect(paper, 112 + side * (5 + spread), y, 5, 6, 1);
        }
        rect(accent, 106, pullY - 10, 22, 25, 5);
        path(accent, 7, 117, pullY + 9, 138, pullY + 28);
        oval(accent, 141, pullY + 32, 11); oval(ink, 141, pullY + 32, 5);
        if (action === "unzip") grip(143, pullY + 32, .52, -.2, phase(.03, .25) - phase(.87, .99));
        return;
      }
      rect(enamel, -169, -109, 338, 223, 32);
      const x = action === "unzip" ? 130 - 241 * phase(0.28, 0.83) : 15;
      const swing = action === "unzip" ? phase(0.12, 0.27) - phase(0.84, 0.96) : 0;
      const tx = x - 12 - 31 * swing,
        ty = 63 - 14 * swing;
      for (const side of [-1, 1]) {
        path(paper, 14, -158, 0, x, 0, 161, side * 36);
        for (let j = -144; j <= 150; j += 12) {
          const spread = Math.max(0, (j - x) / (161 - x));
          rect(ink, j, side * (8 + spread * 36) - 4, 7, 9);
        }
      }
      rect(ink, x - 19, -24, 38, 48, 10);
      path(accent, 11, x, 0, tx, ty);
      oval(accent, tx, ty, 17);
      oval(paper, tx, ty, 8);
      if (action === "unzip") {
        const close = phase(0.03, 0.25) - phase(0.85, 0.98);
        grip(tx + 30 * (1 - close), ty, 0.69, 0.32, close);
      }
    } else if (action === "pottery") {
      if (/เตาเผา/.test(subjectText)) {
        // Masonry arch with a dark mouth, sill and chimney; keep the pottery
        // outside so an old kiln does not imply an active fire.
        rect(dim(.6), 80, -162, 45, 74, 4);
        oval(dim(.65), 72, -7, 107, 124);
        rect(dim(.65), -35, -7, 214, 125, 3);
        const cavity = mix(paper, "#000000", .7);
        oval(cavity, 72, 21, 70, 80);
        rect(cavity, 2, 21, 140, 94);
        rect(accent, -47, 109, 238, 16, 3);
        for (let j = 0; j < 9; j++) {
          const a = pi + j * pi / 8;
          path(paper + "70", 3, 72 + 77 * Math.cos(a), 20 + 88 * Math.sin(a), 72 + 103 * Math.cos(a), 20 + 119 * Math.sin(a));
        }
        ctx.translate(-60, 29); ctx.scale(.64, .64);
      }
      glow(accent, 98, -63, 143, 0.24);
      if (!/เตาเผา/.test(subjectText)) {
        oval(dim(0.2), 85, 0, 118, 131);
        oval(paper, 85, 36, 83, 90);
        rect(paper, 2, 35, 166, 95);
      }
      oval(enamel, -49, 45, 93, 84);
      path(primary, 0, -129, 4, -93, -58, -99, -95, 1, -95, -5, -58, 31, 4);
      oval(accent, -49, -95, 55, 14);
      oval(paper, -49, -95, 41, 9);
      for (let j = 0; j < 3; j++) rect(accent, -134, 16 + j * 12, 170, 4, 2);
      oval(ink + "44", -107 + 92 * t, 67, 10, 21);
      oval(dim(0.64), -49, 128, 130, 11);
    } else if (action === "library") {
      const seating = /พื้นที่อ่าน|นั่งอ่าน|ที่นั่ง|สมาธิ/.test(subjectText);
      if (seating) {
        // Shelves establish the location; an open book, desk and chairs
        // establish a usable reading area without claiming occupancy.
        for (let i = 0; i < 9; i++) rect(i % 3 ? dim(.48) : primary, -155 + i * 35, -135, 25, 71 + i % 3 * 10, 3);
        rect(ink, -166, -47, 332, 9, 3);
        for (const side of [-1, 1]) {
          const x = side * 115;
          rect(primary, x - 27, 7, 54, 57, 8);
          rect(ink, x - 31, 69, 62, 10, 3);
          for (const leg of [-22, 22]) path(ink, 5, x + leg, 77, x + leg, 127);
        }
        rect(primary, -87, 47, 174, 14, 5);
        for (const x of [-66, 66]) path(ink, 6, x, 60, x, 130);
        for (const side of [-1, 1]) path(paper, 0, 0, 41, side * 59, 30, side * 50, 4, 0, 17);
        path(ink, 3, -50, 4, 0, 17, 50, 4);
        path(ink, 2, 0, 17, 0, 41);
        path(dim(.55), 2, 9, 22, 40 + 7 * t, 15, 44, 29);
        return;
      }
      for (let i = 0; i < 8; i++) {
        const h = 118 + ((i * 33) % 84),
          x = i * 38 - 150;
        rect(i % 3 === 0 ? primary : dim(0.44), x, 48 - h, 32, h, 5);
        rect(ink, x + 4, 63 - h, 24, 5);
      }
      for (const sign of [-1, 1]) {
        ctx.save();
        ctx.scale(sign, 1);
        path(ink, 0, 0, 25, 117, -2, 120, 112, 0, 132);
        for (let j = 0; j < 4; j++) path(paper, 3, 15, 44 + j * 18, 15 + 86 * t, 44 + j * 18 - 17 * t);
        ctx.restore();
      }
    } else {
      rect(ink, -130, -38, 260, 164, 10);
      rect(paper, -86, -8, 172, 12, 6);
      ctx.translate(0, 63);
      ctx.scale(0.87 + 0.08 * Math.sin(4 * pi * p), 0.87 + 0.08 * Math.sin(4 * pi * p));
      for (const x of [-21, 21]) oval(primary, x, -12, 24);
      path(primary, 0, -42, 0, 42, 0, 0, 41);
    }
    return;
  }

  // Establish a horizon, then move the subject against slower distant
  // silhouettes. Keep sky and ground within the same palette as the clip.
  const ferry = action === "ferry" || action === "raft";
  const historic =
    ferry ||
    action === "gate" ||
    action === "open-gate" ||
    action === "village" ||
    action === "cart-road" ||
    action === "road" ||
    action === "canal" ||
    action === "cross-canal" ||
    action === "market";
  const sun = historic ? accent : mix(primary, paper, 0.75);
  glow(sun, 360, 280, 255, 0.36);
  oval(sun, 360, 280, 68);
  if (historic) {
    // A warm receding skyline with a much slower drift than the foreground.
    // Use a fixed distribution so seeking doesn't move the flecks.
    const gold = mix(primary, accent, 0.53);
    for (let i = 0; i < 54; i++) {
      const x = (i * 113 + 17 - 8 * p) % 540,
        y = 160 + ((i * 67) % 208);
      oval(gold + "62", x, y, i % 4 === 0 ? 1.7 : 0.8);
    }
    for (let j = 0; j < 4; j++) {
      const x = 38 + j * 165 - 14 * p,
        y = 347 + 32 * Math.cos(j * 4);
      const far = mix(paper, gold, 0.14 + (j % 2) * 0.12);
      path(far, 0, x - 43, y + 54, x - 15, y + 8, x, y - 68, x + 15, y + 8, x + 43, y + 54);
      for (let k = 0; k < 4; k++) rect(far, x - 10 - 4 * k, y - 18 + 10 * k, 20 + k * 8, 5);
      path(far, 2, x, y - 87, x, y - 41);
    }
  }

  for (let j = 0; j < 2; j++) {
    ctx.save();
    ctx.translate(-p * (8 + j * 22), 0);
    const fill = dim(0.12 + j * 0.11);
    for (let i = 0; i < 20; i++) {
      const x = i * 33,
        top = 270 + j * 55 + ((i * 73 + j * 11) % 68);
      if (historic) {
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
  if (action !== "rail" && !ferry) {
    const t = phase(0.04, 0.94);
    const water =
      action === "village" ||
      action === "canal" ||
      action === "cross-canal" ||
      action === "close-bridge" ||
      action === "bridge" ||
      (action === "market" && /น้ำ|คลอง/.test(actionText));
    if (water)
      for (let i = 0; i < 46; i++) {
        const x = ((i * 113) % 540) + 11 * Math.sin(6 * p + i),
          y = 418 + ((i * 47) % 98);
        path(ink + "55", 2, x, y, x + (i % 11) * 4, y);
      }
    if (action === "canal") {
      // The promenade recedes along one bank, leaving the water visible.
      path(dim(0.48), 0, 0, 426, 180, 426, 347, 520, 0, 520);
      for (let i = 0; i < 6; i++) {
        const x = 176 + i * 31;
        path(ink, 3, x, 392 + i * 17, x, 425 + i * 17);
      }
      path(ink, 4, 176, 392, 331, 477);
    }
    if (action === "cross-canal") {
      // Both dry landings remain on screen, so the span visibly connects
      // opposite banks rather than running along the near bank.
      for (const side of [0, 1]) {
        rect(dim(.3), side ? 455 : 0, 395, 85, 130);
        path(ink, 4, side ? 455 : 85, 395, side ? 455 : 85, 525);
      }
      path(primary, 0, 56, 409, 484, 409, 484, 434, 56, 434);
      path(ink, 5, 56, 434, 484, 434);
      for (let i = 0; i < 15; i++) path(ink + "85", 2, 65 + i * 29, 411, 65 + i * 29, 432);
      for (let i = 0; i < 8; i++) path(ink, 5, 62 + i * 59, 375, 62 + i * 59, 409);
      path(ink, 5, 62, 375, 475, 375);
      // A restrained highlight follows the whole connection, not a new route.
      path(accent, 3, 65, 418, 65 + 407 * t, 418);
    }
    if (action === "bridge" || action === "close-bridge") {
      for (const x of [111, 429]) {
        rect(ink, x - 10, 250, 20, 209, 4);
        for (let i = -3; i <= 3; i++) path(dim(0.72), 3, x, 267, x + 43 * i, 391);
      }
      rect(primary, 0, 389, 540, 18);
      rect(ink, 0, 383, 540, 6);
      if (action === "close-bridge") {
        // Lower a striped barrier on its pivot only for an explicit closure.
        rect(dim(0.42), 147, 347, 26, 58, 4);
        ctx.save();
        ctx.translate(160, 354);
        ctx.rotate(-0.66 * (1 - phase(0.14, 0.68)));
        rect(ink, -9, -11, 222, 22, 4);
        for (let i = 0; i < 6; i++) {
          const x = 8 + i * 34;
          path(primary, 0, x, -11, x + 17, -11, x + 5, 11, x - 12, 11);
        }
        ctx.restore();
        oval(ink, 160, 354, 13);
        oval(paper, 160, 354, 5);
        const show = phase(0.66, 0.81);
        if (show > 0) {
          oval(ink, 270, 308, 34 * show);
          oval(primary, 270, 308, 30 * show);
          rect(ink, 270 - 21 * show, 308 - 5 * show, 42 * show, 10 * show, 2);
        }
      }
    } else if (action === "gate" || action === "open-gate") {
      const gap = action === "open-gate" ? t : 0;
      rect(mix(paper, primary, 0.37), 0, 339, 540, 100);
      rect(primary, 146, 261, 248, 192);
      rect(paper, 202, 307, 136, 147);
      for (const sign of [-1, 1]) {
        const w = 68 - 54 * gap;
        rect(dim(0.22), sign < 0 ? 202 : 338 - w, 307, w, 146);
        oval(accent, sign < 0 ? 201 + w * 0.79 : 339 - w * 0.79, 380, 5);
      }
      for (let i = 0; i < 2; i++) {
        const w = 159 - 45 * i,
          y = 275 - i * 44;
        path(accent, 0, 270 - w, y, 270, y - 84, 270 + w, y);
        path(primary, 0, 270 - w + 19, y - 7, 270, y - 75, 270 + w - 19, y - 7);
      }
      for (const sign of [-1, 1]) {
        const x = 270 + sign * 95;
        rect(mix(primary, paper, 0.42), x - 8, 274, 16, 176);
        for (let i = 0; i < 8; i++) rect(accent + "80", x - 6, 279 + i * 20, 12, 2);
        oval(accent, x, 323, 10, 15);
        glow(accent, x, 325, 42, 0.22);
        path(accent, 2, x, 338, x, 354);
      }
      for (let i = 0; i < 4; i++) path(accent + "85", 2, 198 - 19 * i, 457 + i * 12, 342 + 19 * i, 457 + i * 12);
    } else if (action === "road" || action === "cart-road") {
      path(dim(0.45), 0, 262, 382, 278, 382, 475, 522, 61, 522);
      for (let i = 0; i < 5; i++) {
        const d = ((i + p) / 5) ** 2;
        path(ink, 2 + d * 6, 270, 382 + 132 * d, 270, 382 + 146 * d);
      }
      if (action === "cart-road") {
        ctx.save();
        const fade = phase(0.42, 0.84);
        ctx.globalAlpha *= 1 - fade;
        path(mix(primary, paper, 0.52), 0, 260, 382, 280, 382, 478, 525, 58, 525);
        ctx.translate(180 + 138 * t, 410 + 2 * Math.sin(24 * p));
        path(accent, 6, -83, -18, 148, -18);
        for (let j = 0; j < 5; j++) rect(j % 2 ? primary : accent, -89 + 3 * j, -73 + 10 * j, 168 - 6 * j, 9, 2);
        for (const x of [-59, 48]) {
          ctx.save();
          ctx.translate(x, 0);
          ctx.rotate((138 * t) / 37);
          oval(paper, 0, 0, 40);
          oval(accent, 0, 0, 36);
          oval(paper, 0, 0, 31);
          for (let j = 0; j < 10; j++) {
            ctx.rotate(pi / 5);
            path(accent, 3, 0, 0, 31, 0);
          }
          oval(primary, 0, 0, 8);
          ctx.restore();
        }
        ctx.restore();
      }
    } else if (action === "market" || action === "village") {
      const station = action === "market" && /หน้าสถานี/.test(subjectText);
      const temporary = action === "market" && /ชั่วคราว/.test(subjectText);
      if (station) {
        rect(dim(.42), 113, 233, 314, 168, 5);
        path(ink, 0, 91, 242, 270, 193, 449, 242);
        rect(paper, 223, 264, 94, 137, 28);
        // A train-front pictogram establishes a station without inventing a
        // station name, departure time or platform number.
        rect(ink, 247, 215, 46, 42, 8);
        rect(paper, 254, 220, 32, 19, 3);
        for (const x of [255, 285]) oval(accent, x, 247, 3);
        path(ink, 3, 256, 257, 249, 265); path(ink, 3, 284, 257, 291, 265);
        for (const x of [143, 352]) rect(paper, x, 277, 45, 58, 4);
        path(dim(.3), 0, 223, 401, 317, 401, 350, 446, 190, 446);
      }
      for (let i = 0; i < (station ? 2 : 3); i++) {
        const x = station ? 100 + i * 340 : 102 + i * 177 - 17 * p,
          y = station ? 445 : 405 - (i % 2) * 30;
        const wood = mix(primary, paper, 0.63);
        if (!temporary) {
          rect(wood, x - 73, y - 93, 146, 106);
          for (let j = 0; j < 11; j++) rect(ink + "29", x - 68 + 13 * j, y - 87, 2, 93);
        } else {
          // Open-sided collapsible tables, canopy poles and feet distinguish
          // a temporary forecourt market from permanent wooden shops.
          for (const sign of [-1, 1]) {
            path(ink, 4, x + sign * 57, y - 5, x - sign * 57, y + 26);
            path(ink, 3, x + sign * 53, y - 93, x + sign * 77, y + 28);
            rect(ink, x + sign * 77 - 8, y + 26, 16, 4, 1);
          }
          rect(primary, x - 73, y - 9, 146, 10, 2);
        }
        if (water) {
          for (let j = 0; j < 12; j++) {
            const w = 68 - 2 * j,
              dx = x + 9 * Math.sin(j * 4 + p * 8);
            rect(j % 3 === 0 ? accent + "55" : primary + "44", dx - w, 435 + j * 6, w * 2, 2 + (j % 3));
          }
        }
        for (const side of [-53, 53]) rect(ink, x + side, y - 99, 7, 123);
        if (action === "market") {
          for (let j = 0; j < 8; j++) {
            const ax = x - 80 + 20 * j;
            rect(j % 2 === 0 ? primary : accent, ax, y - 118, 20, 49, 6);
          }
          if (!temporary) rect(paper, x - 47, y - 68, 95, 58);
          for (let j = 0; j < 7; j++) oval(j % 3 === 1 ? accent : primary, x - 38 + j * 13, y - 13 - (j % 2) * 10, 9);
        } else {
          path(primary, 0, x - 86, y - 84, x, y - 165, x + 86, y - 84);
          path(mix(primary, paper, 0.28), 0, x - 88, y - 82, x, y - 156, x + 88, y - 82);
          for (let j = 0; j < 6; j++)
            path(accent + "80", 2, x - 11 * j, y - 150 + 12 * j, x + 11 * j, y - 150 + 12 * j);
          path(
            accent,
            4,
            x - 85,
            y - 90,
            x - 89,
            y - 101,
            x - 80,
            y - 87,
            x,
            y - 165,
            x + 80,
            y - 87,
            x + 89,
            y - 101,
            x + 85,
            y - 90,
          );
          glow(accent, x, y - 43, 68, 0.32);
          rect(accent, x - 23, y - 62, 46, 38);
          rect(paper, x - 2, y - 62, 4, 38);
        }
      }
    } else if (action === "platform" || action === "platform-change" || action === "bus") {
      const bus = action === "bus",
        x = bus ? 97 : 12;
      if (!bus) {
        path(ink, 5, 0, 459, 540, 459);
        rect(dim(0.5), 75, 249, 12, 193);
        path(primary, 14, 46, 249, 197, 249, 218, 267);
      }
      rect(ink, x, 302, 540 - 2 * x, 116, 21);
      rect(primary, x, 380, 540 - 2 * x, 19);
      for (let i = 0; i < (bus ? 6 : 9); i++) rect(paper, x + 15 + i * 55, 317, 45, 49, 7);
      for (const dx of [x + 65, 475 - x]) {
        oval(paper, dx, 419, bus ? 31 : 21);
        oval(ink, dx, 419, bus ? 17 : 12);
      }
      rect(ink + "55", x + 25 + t * 215, 319, 13, 44);
      if (action === "platform-change") {
        // Interchange symbol with opposing paths. No invented number or direction.
        rect(primary, 194, 196, 152, 90, 11);
        for (const side of [-1, 1]) {
          ctx.save();
          ctx.translate(270, 241);
          ctx.scale(side, side);
          const edge = 15 + 32 * t;
          path(ink, 7, -43, -13, edge, -13, edge - 14, -26);
          path(ink, 7, edge, -13, edge - 14, 0);
          ctx.restore();
        }
      }
    } else if (action === "canal" || action === "park") {
      for (let i = 0; i < (water ? 4 : 7); i++) {
        const x = i * 79 + 48 - 24 * p,
          y = 399 + (i % 3) * 11;
        const leaves = mix(primary, accent, 0.07 + (i % 3) * 0.13);
        oval(leaves, x, y - 85, 39, 52 + (i % 2) * 29);
        path(ink, 6, x, y, x, y - 94);
        path(ink, 4, x, y - 48, x - 20, y - 72);
      }
      rect(dim(0.6), 0, 411, 540, 11);
      if (!water) path(dim(0.27), 0, 256, 422, 297, 422, 478, 517, 64, 517);
    }
    return;
  }

  if (ferry) {
    for (let i = 0; i < 83; i++) {
      const x = (i * 101 + 8 * Math.sin(i + p * 6)) % 540,
        y = 414 + ((i * 43) % 106);
      path(Math.abs(x - 355) < 62 ? accent + "98" : ink + "33", 1.5, x, y, x + (i % 9) * 5, y);
    }
    const crossing = action === "ferry" && /ข้าม(?:ฟาก|แม่น้ำ|คลอง|ฝั่ง)/.test(subjectText);
    if (crossing) {
      for (const side of [0, 1]) {
        const x = side ? 440 : 0;
        rect(dim(.4), x, 455, 100, 71);
        rect(primary, x, 420, 100, 10, 2);
        for (const dx of [14, 85]) path(ink, 6, x + dx, 395, x + dx, 480);
        path(ink, 4, x + 14, 395, x + 85, 395);
      }
    }
    ctx.save();
    ctx.translate(crossing ? 143 + 254 * phase(.15, .85) : 73 + 384 * p, 426 + 2.5 * Math.sin(p * pi * 4));
    ctx.rotate(0.026 * Math.sin(p * pi * 4));
    for (let i = 0; i < 6; i++) path(ink + "80", 1.8, -88, 8 + i * 2, -132 - 17 * Math.sin(i + p * 6), 9 + i * 3);
    if (action === "raft") {
      for (let j = 0; j < 5; j++) {
        rect(j % 2 ? accent : primary, -100 + j * 4, -25 + j * 8, 201, 8, 4);
        oval(paper, 98 + j * 4, -21 + j * 8, 3);
      }
      for (const x of [-55, 69]) path(ink, 5, x, -25, x + 16, 12);
      path(ink, 5, -77, 20, -30, -121);
      ctx.restore();
      return;
    }
    path(ink, 0, -119, -18, -70, -7, 68, -7, 117, -33, 98, -9, 60, 9, -79, 9);
    path(primary, 0, -104, -11, -52, -2, 74, -2, 103, -18, 70, 2, -75, 2);
    if (crossing) {
      for (const x of [-68, 68]) path(ink, 4, x, -11, x, -79);
      path(accent, 0, -92, -77, -70, -99, 70, -99, 92, -77);
      for (const x of [-31, 29]) {
        oval(ink, x, -58, 10);
        path(primary, 15, x, -42, x, -20);
      }
      path(ink, 4, -80, -14, 80, -14);
      ctx.restore();
      return;
    }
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
