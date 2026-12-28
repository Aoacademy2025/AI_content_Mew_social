import type { MotionTemplateConfig } from "../lib/motion-broll-catalog";
import { isFirstLookText } from "../lib/look";
import { motionTextBoundaries } from "../lib/motion-text";
import { priceTags } from "../lib/spoken-price";
import { paintExpertSteps } from "./expert-steps";
import { breakLines } from "./motion-lines";
import { motionClock } from "./motion-reveal";
import { paintShopScreen, shopScreen, type ShopScreen } from "./study-shop-screens";

type Canvas = CanvasRenderingContext2D;
type Ink = string | CanvasGradient;
const turn = 2 * Math.PI;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const enter = (p: number, start: number, span: number) => 1 - (1 - clamp((p - start) / span)) ** 4;

// All coordinates, including light falloff and contact shadows, are in the
// scene's local 540 × 960 space. No cached gradients or frame-to-frame state.
function brushes(c: Canvas) {
  function stops(g: CanvasGradient, colors: string[]) {
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
    return g;
  }
  function linear(x: number, y: number, dx: number, dy: number, ...colors: string[]) {
    return stops(c.createLinearGradient(x, y, dx, dy), colors);
  }
  function radial(x: number, y: number, r: number, ...colors: string[]) {
    return stops(c.createRadialGradient(x, y, 0, x, y, r), colors);
  }
  function fill(ink: Ink) {
    c.fillStyle = ink;
    c.fill();
  }
  function stroke(ink: Ink, w: number) {
    c.strokeStyle = ink;
    c.lineWidth = w;
    c.stroke();
  }
  function box(x: number, y: number, w: number, h: number, r: number, ink: Ink) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    fill(ink);
  }
  function oval(x: number, y: number, w: number, h: number, ink: Ink, a = 0) {
    c.beginPath();
    c.ellipse(x, y, w, h, a, 0, turn);
    fill(ink);
  }
  function glow(x: number, y: number, w: number, h: number, color: string) {
    c.save();
    c.translate(x, y);
    c.scale(w, h);
    c.fillStyle = radial(0, 0, 1, color, color.slice(0, 7) + "00");
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }
  function line(ink: Ink, w: number, x: number, y: number, ...points: number[]) {
    c.beginPath();
    c.moveTo(x, y);
    for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
    stroke(ink, w);
  }
  function star(x: number, y: number, r: number, ink: Ink) {
    c.beginPath();
    c.moveTo(x, y - r);
    c.quadraticCurveTo(x + r * .08, y - r * .08, x + r, y);
    c.quadraticCurveTo(x + r * .08, y + r * .08, x, y + r);
    c.quadraticCurveTo(x - r * .08, y + r * .08, x - r, y);
    c.quadraticCurveTo(x - r * .08, y - r * .08, x, y - r);
    fill(ink);
  }
  return { linear, radial, fill, stroke, box, oval, glow, line, star };
}
export type Brushes = ReturnType<typeof brushes>;

type Product = "book" | "template" | "course" | "bag";

function product(c: Canvas, b: Brushes, kind: Product, orange: string) {
  const { box, linear, radial, oval, line, star, fill, stroke } = b;
  if (kind === "book") {
    box(-42, -54, 84, 114, 9, "#113b90");
    box(-39, 37, 79, 20, 6, "#fffaf2");
    line("#d2c8ae", 1.4, -29, 53, 39, 53);
    box(-42, -57, 84, 107, 8, linear(-42, -56, 38, 48, "#7dbdff", "#2467d5", "#153795"));
    line("#154496", 3, -31, -55, -31, 47);
    line("#b7dfff", 1.2, -29, -55, -29, 47);
    star(4, -2, 26, "#fff9db");
    star(24, -22, 8, "#ffe08a");
    c.beginPath();
    c.moveTo(11, 31);
    c.lineTo(24, 31);
    c.lineTo(24, 66);
    c.lineTo(17, 59);
    c.lineTo(11, 66);
    fill("#ff953e");
  } else if (kind === "template") {
    box(-41, -49, 94, 112, 9, "#e27428");
    box(-46, -54, 94, 112, 9, "#ffc480");
    box(-51, -59, 94, 112, 9, linear(-45, -54, 28, 40, "#fffefa", "#fff3dc"));
    stroke("#f2c495", 1.6);
    box(-43, -50, 78, 49, 5, linear(-23, -50, 2, -1, "#ffc977", orange));
    oval(17, -35, 8, 8, "#fff1c1");
    c.beginPath();
    c.moveTo(-41, -3);
    c.lineTo(-15, -33);
    c.lineTo(2, -14);
    c.lineTo(11, -22);
    c.lineTo(32, -3);
    fill("#ffebc5");
    box(-43, 6, 35, 38, 4, "#fba367");
    box(-2, 6, 37, 16, 4, "#ffcf90");
    box(-2, 28, 37, 16, 4, "#ae4c20");
  } else if (kind === "course") {
    box(-60, -43, 120, 86, 9, "#242647");
    box(-55, -38, 110, 76, 6, radial(-21, -21, 100, "#ab95ff", "#6157de", "#36308d"));
    oval(0, 0, 23, 23, "#fffaf3");
    c.beginPath();
    c.moveTo(-6, -12);
    c.lineTo(13, 0);
    c.lineTo(-6, 12);
    fill("#5147b4");
    box(-68, 41, 136, 8, 4, linear(0, 41, 0, 49, "#fcfcff", "#9298b3"));
    box(-14, 41, 28, 3, 1.5, "#696c86");
  } else {
    c.beginPath();
    c.arc(0, -36, 21, Math.PI, turn);
    stroke("#9b390b", 7);
    stroke("#ffe3ab", 3.5);
    box(-46, -37, 92, 80, 9, linear(-45, -29, 42, 53, "#ffb442", orange, "#cc3905"));
    stroke("#ffffff55", 2);
    for (const x of [-21, 21]) oval(x, -29, 3, 3, "#ffe9ab");
    star(0, 3, 24, "#ffffec");
  }
}

function productGrid(c: Canvas, b: Brushes, p: number, orange: string) {
  const kinds: Product[] = ["book", "template", "course", "bag"];
  kinds.forEach((kind, i) => {
    const settle = enter(p, .045 * i, .3);
    const focus = Math.exp(-(((p - (.27 + i * .17)) / .1) ** 2));
    c.save();
    c.translate(i % 2 ? 44 : -44, (i < 2 ? -26 : 88) + 16 * (1 - settle));
    const scale = .77 + .23 * settle + .05 * focus;
    c.scale(scale, scale);
    b.box(-40, -49, 80, 102, 10, "#a674452d");
    b.box(-40, -52, 80, 102, 10, i % 2 ? "#ffead2" : "#e5edff");
    b.stroke("#fffdf9", 2);
    b.glow(1, 36, 34, 6, "#68422861");
    c.translate(0, -3 - 5 * focus);
    c.scale(.51, .51);
    c.rotate((i % 2 ? 1 : -1) * (.09 + (1 - settle) * .35));
    product(c, b, kind, orange);
    c.restore();
  });
}

function checkout(c: Canvas, b: Brushes, p: number, orange: string) {
  const { box, linear, fill, stroke, oval, line, glow } = b;
  const tap = Math.exp(-(((p - .47) / .055) ** 2));
  const approach = 1 - enter(p, .08, .39);
  box(-84, -139, 168, 169, 19, linear(0, -131, 0, 28, "#ffe7c1", "#ffcd88"));
  glow(0, 9, 61, 10, "#93502383");
  c.save();
  c.translate(0, -45 - 7 * Math.sin(turn * p));
  c.scale(1.15, 1.15);
  product(c, b, "bag", orange);
  c.restore();

  // A tactile press, without a payment result or invented order details.
  box(-83, 55, 166, 58, 29, "#ad3b04");
  c.save();
  c.translate(0, 6 * tap);
  box(-83, 48, 166, 58, 29, linear(0, 48, 0, 106, "#ff993b", orange, "#e65306"));
  line("#fffff8", 3.7, -38, 62, -30, 62, -23, 84, -2, 84, 4, 68, -27, 68);
  for (const x of [-21, -5]) oval(x, 91, 3.2, 3.2, "#fffdf7");
  line("#fffff8", 4, 16, 76, 43, 76, 33, 66);
  line("#fffff8", 4, 43, 76, 33, 86);
  c.restore();
  const ripple = clamp((p - .47) / .31);
  c.save();
  c.globalAlpha = 1 - ripple;
  if (ripple > 0) {
    oval(32, 81, 10 + ripple * 58, 10 + ripple * 58, "transparent");
    stroke("#ffffff", 3);
  }
  c.restore();
  c.save();
  c.translate(32 + 7 * approach, 83 + 46 * approach + tap * 6);
  c.rotate(-.16);
  c.scale(1 - .14 * tap, 1 - .14 * tap);
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(35, 29);
  c.lineTo(19, 30);
  c.lineTo(26, 48);
  c.lineTo(15, 52);
  c.lineTo(9, 34);
  c.lineTo(-3, 45);
  c.closePath();
  stroke("#fffcf4", 8);
  fill(linear(0, 0, 30, 50, "#4b99ff", "#1355d1", "#133582"));
  c.restore();
}

function profileScreen(c: Canvas, b: Brushes, orange: string) {
  const { box, oval, line, linear, stroke } = b;
  // A profile portrait and post thumbnails, without invented handles or counts.
  oval(-47, -108, 33, 33, linear(-64, -139, -33, -78, "#ffbb54", orange, "#cd430b"));
  stroke("#fffdf8", 3);
  oval(-47, -116, 10, 10, "#fffdf8");
  oval(-47, -94, 17, 9, "#fffdf8");
  box(-2, -121, 64, 9, 4.5, "#382c2a");
  box(-2, -103, 44, 6, 3, "#c4b8af");
  // The title and caption already say "bio" and "link", so the phone shows them without words.
  box(-75, -58, 34, 8, 4, "#382c2a");
  line("#dfd5c9", 2, -32, -49, 74, -49);
  box(-79, -32, 158, 52, 26, "#fff8ec");
  c.save();
  c.setLineDash([5, 5]);
  stroke(orange, 2);
  c.restore();
  const tiles: Product[] = ["book", "template", "bag", "course", "bag", "book"];
  tiles.forEach((kind, i) => {
    c.save();
    c.translate((i % 3 - 1) * 55, i < 3 ? 63 : 120);
    box(-25, -26, 50, 52, 6, i % 2 ? "#ffdfba" : "#deeaff");
    c.scale(.31, .31);
    product(c, b, kind, orange);
    c.restore();
  });
}

function placeProfileLink(c: Canvas, b: Brushes, p: number, orange: string) {
  const { box, glow, stroke, line, oval, star, linear } = b;
  const t = clamp((p - .05) / .39);
  const slide = 1 - t * t * (3 - 2 * t);
  const snap = Math.exp(-(((p - .44) / .052) ** 2));
  const placed = enter(p, .44, .18);
  c.save();
  c.translate(144 * slide, -6 - 60 * slide - 15 * Math.sin(t * Math.PI));
  c.rotate(.13 * slide);
  const scale = 1 + .09 * slide - .06 * snap;
  c.scale(scale, scale);
  glow(1, 22, 98, 17, "#76302055");
  box(-79, -23, 158, 52, 26, "#d9530a");
  box(-79, -26, 158, 52, 26, linear(0, -26, 0, 27, "#ffffff", "#fff4de"));
  stroke(orange, 3);
  c.save();
  c.translate(-52, 0);
  c.rotate(-.76);
  for (const x of [-16, 2]) {
    box(x, -6, 14, 12, 6, "transparent");
    stroke("#1950b2", 3.4);
  }
  line("#1950b2", 3.4, -6, 0, 6, 0);
  c.restore();
  box(-27, -5, 56, 10, 5, "#15499f");
  if (placed) {
    c.translate(53, 0);
    c.scale(placed, placed);
    oval(0, 0, 16, 16, orange);
    line("#fff", 3.7, -7, 0, -2, 5, 7, -5);
    star(38, -37, 11, orange);
    star(54, -22, 6, orange);
  }
  c.restore();
}

function phone(c: Canvas, b: Brushes, screen: "link" | "shop" | "grid" | "checkout" | "profile", p: number, orange: string, ink: string, own?: { side: 1 | -1; paint: () => void }) {
  const { box, linear, radial, oval, stroke, line, glow } = b;
  const solo = !!own || screen === "grid" || screen === "checkout" || screen === "profile";
  const side = own?.side ?? (screen === "shop" || screen === "grid" ? 1 : -1);
  const open = enter(p, screen === "shop" ? .04 : 0, .23);
  c.save();
  if (solo) {
    c.translate(270 + side * 62, 548 + 35 * (1 - open));
    c.rotate(side * (.05 + .08 * (1 - open)));
    c.scale(1.36, 1.36);
  } else {
    c.translate(270 + side * (101 + 18 * open), (screen === "shop" ? 530 : 512) + 48 * (1 - open));
    c.rotate(side * (.065 + .06 * open));
  }
  // Satin metal frame, bevels, side keys, lens and a screen under glass.
  box(-105, -126, 210, 96, 4, "#90877e");
  box(-102, -190, 204, 389, 32, linear(0, -190, 0, 199, "#f5ede1", "#49433e", "#f8efe2", "#9d948c", "#50463d"));
  box(-100, -191, 200, 386, 31, "#211e1d");
  stroke("#ffffff8c", 1.6);
  box(-94, -184, 188, 372, 25, linear(0, -184, 0, 180, "#fffefc", "#f5eadc"));
  c.save();
  c.clip();
  if (!own && (screen === "shop" || screen === "grid")) {
    // Striped scalloped awning and a miniature shop window.
    if (screen === "shop") box(-83, -122, 166, 190, 13, linear(-68, -120, 54, 67, "#f6c88f", "#ffedcf", "#f0c28b"));
    glow(0, -79, 105, 37, "#68341f65");
    for (let i = -3; i <= 3; i++) {
      const tint = i % 2 ? ["#fff9ee", "#ffffff", "#ecdcc7"] : ["#da500e", orange, "#e95509"];
      box(i * 24 - 12, -140, 24.2, 50, 12, linear(0, -139, 0, -90, ...tint));
    }
  }
  if (own) {
    own.paint();
  } else if (screen === "profile") {
    profileScreen(c, b, orange);
  } else if (screen === "grid") {
    productGrid(c, b, p, orange);
  } else if (screen === "checkout") {
    checkout(c, b, p, orange);
  } else if (screen === "shop") {
    glow(2, 46, 61, 10, "#93502383");
    const lift = 1 - enter(p, .22, .21);
    c.save();
    c.translate(0, 9 * lift - 3 * Math.sin(turn * p));
    c.rotate(.045 - lift * .1);
    product(c, b, "bag", orange);
    c.restore();
    box(-75, 84, 150, 50, 25, orange);
    line("#fffaf0", 4, -13, 109, 13, 109, 4, 100);
    line("#fffaf0", 4, 13, 109, 4, 118);
  } else {
    box(-94, -184, 188, 136, 0, linear(-90, -170, 65, -63, "#ffd393", "#ffecd7"));
    oval(0, -37, 115, 35, "#fffaf4");
    oval(0, -98, 43, 43, "#fffcf7");
    oval(0, -98, 39, 39, radial(-12, -120, 61, "#ffbc49", orange, "#d44307"));
    c.save();
    c.translate(0, -98);
    c.rotate(-.73);
    for (const x of [-28, 2]) {
      box(x, -10, 26, 20, 10, "transparent");
      stroke("#fffdf4", 5);
    }
    line("#fffdf4", 5, -11, 0, 11, 0);
    c.restore();
    // Link controls use only pictograms. There are no sample URLs, prices or stats.
    for (let i = 0; i < 3; i++) {
      const y = -10 + 57 * i;
      box(-79, y - 22, 158, 44, 22, "#fffefa");
      stroke(i ? "#e2d8cf" : orange, i ? 1.5 : 4);
      if (i) {
        line(ink, 3, 48, y, 59, y - 11, 49, y - 11);
        line(ink, 3, 59, y - 11, 59, y - 1);
      }
      if (i === 0) {
        box(-64, y - 7, 23, 19, 4, "#2765ce");
        c.beginPath();
        c.arc(-52.5, y - 6, 6, Math.PI, turn);
        stroke("#2765ce", 3);
        line("#fff9ee", 2.5, -57, y - 1, -57, y + 1);
        line("#fff9ee", 2.5, -48, y - 1, -48, y + 1);
      } else {
        oval(-52, y, 12, 12, i === 1 ? orange : ink);
        line("#fffefa", 2, -55, y - 5, -48, y, -55, y + 5, -55, y - 5);
      }
    }
  }
  box(-37, -177, 74, 18, 9, "#151418");
  oval(26, -168, 4, 4, radial(25, -169, 5, "#355785", "#0a0e15"));
  box(-32, 173, 64, 4, 2, "#2c2421");
  c.fillStyle = linear(-98, -120, 94, 34, "#ffffff40", "#ffffff04", "#ffffff19");
  c.fillRect(-94, -184, 188, 372);
  c.restore();
  if (!own && screen === "profile") placeProfileLink(c, b, p, orange);
  c.restore();
}

function mascot(c: Canvas, b: Brushes, p: number, orange: string, x: number, scale: number, celebrate = false) {
  const { linear, radial, fill, stroke, oval, glow, line, star } = b;
  const show = enter(p, .06, .23);
  const wave = Math.sin(turn * (p * 1.35 - .1));
  const white = (x: number, y: number) => radial(x - 6, y - 9, 33, "#fffefa", "#fff7ee", "#d6bda6");
  c.save();
  c.translate(x, 847);
  const size = Math.abs(scale) * (.79 + .21 * show);
  c.scale(Math.sign(scale) * size, size);
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    glow(55, 4, 77, 12, "#67351080");
    line("#f7e2c9", 23, 35, -80, 42, -32);
    line("#ffffff", 12, 33, -80, 38, -32);
    c.translate(52, -22);
    c.rotate(.075);
    // Blue lace-ups with a raised cream toe and rubber sole.
    oval(4, 7, 51, 19, linear(0, -2, 0, 27, "#fffdf5", "#dfc8af", "#a78972"));
    c.beginPath();
    c.moveTo(-44, 7);
    c.quadraticCurveTo(-48, -36, -28, -31);
    c.bezierCurveTo(9, -22, -3, -45, 18, -26);
    c.bezierCurveTo(26, -18, 55, -12, 53, 7);
    c.quadraticCurveTo(0, 21, -44, 7);
    fill(radial(-6, -28, 58, "#76afff", "#1763da", "#0f308c"));
    oval(33, 1, 21, 13, white(34, 3), .17);
    oval(-23, -9, 5, 5, "#fffef5");
    for (let i = 0; i < 3; i++) line("#fffefa", 4, -1 + i * 6, -20 + i * 5, 10 + i * 6, -25 + i * 5);
    c.restore();
  }

  c.translate(0, -166 + 4 * wave);
  c.rotate(-.065 + wave * .045);
  // Fused round petals around a single softly modelled centre.
  for (let i = 0; i < 8; i++) {
    const a = i * turn / 8;
    const x = 82 * Math.sin(a), y = 82 * Math.cos(a);
    oval(x, y, 45, 49, radial(x - 14, y - 19, 71, "#ffad36", orange, "#dc4505", "#ff9b32"), -a);
  }
  oval(0, 0, 107, 107, radial(0, 0, 107, "#ffbd43", orange, orange, orange + "00"));
  glow(5, 8, 82, 67, "#9f2405b0");
  oval(3, 1, 68, 54, linear(0, -51, 0, 55, "#fff1da", "#fffaf0", "#ffd4ad"), -.03);
  stroke("#ffedcc80", 2);
  const blink = Math.min(1, Math.abs(p - .36) * 56, Math.abs(p - .82) * 56);
  for (const side of [-1, 1]) {
    const x = 7 + side * 31;
    glow(x + side * 7, 12, 16, 8, "#ff8261ae");
    oval(x, -6, 8, 2 + 10 * blink, "#431608");
    if (blink > .65) oval(x + 2, -11, 2.8, 3, "#fffef6");
  }
  c.beginPath();
  c.moveTo(-7, 8);
  c.quadraticCurveTo(7, 14, 21, 7);
  c.bezierCurveTo(19, 29, -3, 30, -7, 8);
  fill("#4d1c0f");
  oval(8, 20, 7.5, 3.8, "#fc7957", -.09);

  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    c.translate(92, 48);
    c.rotate(celebrate || side === 1 ? -.91 + .16 * wave : .62 + .12 * wave);
    line("#dc5a0c", 23, -10, 0, 41, 0);
    line(orange, 19, -10, -3, 41, -3);
    oval(28, 0, 10, 23, white(28, 2));
    const hand = white(52, 2);
    oval(51, 0, 25, 23, hand);
    oval(52, -19, 11, 18, white(52, -18), -.6);
    for (let i = -1; i <= 1; i++) {
      const x = i ? 68 : 73;
      oval(x, 13 * i, 14, 9, white(x, 13 * i), .32 * i);
    }
    oval(55, 0, 21, 21, hand);
    c.restore();
  }
  if (Math.abs(scale) >= 1) star(192, -83, 14 + 4 * wave, orange);
  star(-149, -81, 11, orange);
  c.restore();
}

/** Words of a shop on the net, or of goods. Without one of them the phones and the bag would tell another story. */
const SHOP_WORDS = /ทำมือ|แฮนด์เมด|โฮมเมด|กลิ่น(?!ปาก|ตัว|เท้า|อับ)|รสชาติ|ไซ[ซส]์|เนื้อ(?:ผ้า|ครีม)|ของแท้|รุ่น(?:ใหม่|นี้)|คอลเล[กค]ชั่?น|พร้อมส่ง|ส่งฟรี|ส่วนลด|ลดราคา|สั่ง(?:ซื้อ|ได้|เลย)|จำนวนจำกัด|กระปุก|ร้าน|ขาย|สินค้า|ช้อป|ลิง[กค]์|ออ(?:ร์)?เดอร์|ตะกร้า|โปรไฟล์|ไบโอ|แพลตฟอร์ม|ลูกค้า.*(?:เปิดดู|กดดู|กดเข้า|เข้ามา|เห็น)|\b(?:link|shop|store|bio|sell|order)/iu;

const LISTED = /เช็[คก]|ข้อ(?=นี้|ที่|ต้อง|ห้าม|ควร|สำคัญ|\s|$)|ขั้นตอน|รายการ|ลิสต์|สัญญา|เอกสาร|อย่าลืม|จด(?=ไว้|บันทึก|ลง)|\d+\s*(?:ข้อ|เรื่อง|อย่าง|สิ่ง)/u;

type Plain = "day" | "asks" | "list";
function plainThing(copy: string): Plain | undefined {
  if (/วันไหน|วันที่|กี่วัน|กำหนดส่ง|เดดไลน์|เส้นตาย|ปฏิทิน|นัด(?:หมาย|วัน|คิว)/u.test(copy)) return "day";
  if (/[?？]|ไหม|มั้ย|หรือเปล่า|หรือยัง|(?<!ทุก)(?:อะไร|ใคร(?!ๆ)|ที่ไหน|ทำไม|ยังไง|อย่างไร|เท่าไ|กี่)/u.test(copy)) return "asks";
  return LISTED.test(copy) ? "list" : undefined;
}

/**
 * The guide with something plain: a calendar when a day is named, a question, a sheet of notes for a list, or nothing.
 * `q` runs from the moment its line is said; `p` over the whole card.
 */
function plainScene(c: Canvas, b: Brushes, p: number, orange: string, ink: string, thing: Plain | undefined, q = p) {
  const { box, oval, line, linear } = b;
  const day = thing === "day", asks = thing === "asks";
  b.glow(270, 850, 177, 29, "#69280c77");
  if (!thing) return mascot(c, b, p, orange, 270, 1.5, true);
  c.save();
  c.translate(270, (day || asks ? 424 : 438) - 24 * enter(q, .02, .21));
  c.rotate((day ? .06 : -.05) + .02 * Math.sin(turn * p));
  const size = (day ? .96 : asks ? .92 : .8) * (q === p ? 1 : .6 + .4 * enter(q, 0, .16));
  c.scale(size, size);
  if (day) calendar(c, b, p, orange, ink, false);
  else if (asks) {
    for (const [dy, color] of [[7, "#a4451d"], [0, linear(0, -104, 0, 84, "#ffffff", "#ffe6c4")]] as const) {
      box(-116, -104 + dy, 232, 172, 58, color);
      c.beginPath();
      c.moveTo(-34, 60 + dy);
      c.lineTo(-52, 112 + dy);
      c.lineTo(20, 62 + dy);
      c.closePath();
      b.fill(color);
    }
    c.font = '800 138px "Kanit", "Noto Sans Thai", sans-serif';
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = orange;
    c.fillText("?", 0, -12);
  } else {
    box(-92, -112, 184, 224, 18, "#a4451d");
    box(-92, -120, 184, 224, 18, linear(0, -120, 0, 104, "#ffb451", orange));
    box(-78, -98, 156, 190, 8, linear(0, -98, 0, 92, "#ffffff", "#fff3e0"));
    box(-34, -134, 68, 30, 12, "#1960cc");
    oval(0, -128, 7, 7, "#fffdf5");
    for (let i = 0; i < 5; i++) {
      const k = enter(q, .1 + i * .06, .2);
      oval(-56, -62 + i * 34, 7, 7, orange);
      if (k > 0) line("#cc9c76", 8, -36, -62 + i * 34, -36 + (i % 2 ? 72 : 96) * k, -62 + i * 34);
    }
  }
  c.restore();
  mascot(c, b, p, orange, 270, 1.14, true);
}
function calendar(c: Canvas, { box, line, oval, linear }: Brushes, p: number, orange: string, ink: string, picked: boolean) {
  box(-92, -78, 184, 170, 21, "#a4451d");
  box(-92, -86, 184, 170, 21, linear(0, -86, 0, 84, "#fff", "#ffdeb4"));
  box(-91, -86, 182, 49, 16, linear(0, -86, 0, -37, "#ffb451", orange));
  for (const x of [-46, 46]) line(ink, 10, x, -98, x, -68);
  for (let i = 0; i < 12; i++) {
    const hot = picked && i === 6 && p > .32;
    oval(i % 4 * 39 - 59, Math.floor(i / 4) * 35 - 13, hot ? 14 : 9, hot ? 14 : 9, hot ? "#1960cc" : "#cc8c57");
  }
}

function shopScene(c: Canvas, b: Brushes, p: number, orange: string, ink: string, copy: string, plain?: { thing?: Plain; q: number }) {
  const { linear, glow, stroke, line } = b;
  c.fillStyle = linear(0, 280, 0, 940, "#eedbc000", "#eedbc09a", "#e8d7c3", "#fcf3e800");
  c.fillRect(0, 280, 540, 680);
  glow(225, 510, 430, 370, "#fffdf3");
  const buy = /สั่งซื้อ|ชำระเงิน|สแกนจ่าย|เช็กเอาต์|checkout|place order/iu.test(copy);
  const grid = /รวมสินค้า|เพิ่มสินค้า|หน้าร้าน|หน้าเดียว|catalog|storefront/iu.test(copy);
  const files = /ขายไฟล์|ไฟล์ดิจิทัล|digital files?/iu.test(copy);
  const bookings = /เปิดจอง|จองบริการ|bookings?/iu.test(copy);
  if (/(?:bio|ไบโอ|โปรไฟล์)/iu.test(copy) && /ลิงก์|ลิงค์|link/iu.test(copy)) {
    glow(208, 818, 207, 28, "#67321177");
    glow(404, 848, 164, 26, "#633a2270");
    phone(c, b, "profile", p, orange, ink);
    mascot(c, b, p, orange, 404, -.80, true);
    return;
  }
  if (!buy && !grid && (files || bookings)) {
    const { box, oval } = b;
    glow(270, 850, 177, 29, "#69280c77");
    if (files) {
      c.save();
      c.translate(bookings ? 146 : 270, 398 - 24 * enter(p, .02, .21));
      c.rotate(-.16 + .04 * Math.sin(turn * p));
      c.scale(1.55, 1.55);
      product(c, b, "book", orange);
      c.restore();
    }
    if (bookings) {
      c.save();
      c.translate(files ? 385 : 270, 406 - 28 * enter(p, .12, .28));
      c.rotate(.13);
      calendar(c, b, p, orange, ink, true);
      c.restore();
    }
    mascot(c, b, p, orange, 270, 1.14, true);
    return;
  }
  if (!grid && !buy && /เปิดร้าน|เริ่มขาย|launch (?:a |your )?shop/iu.test(copy)) {
    const { box, star } = b;
    glow(267, 850, 225, 42, "#6a2c0a6b");
    const drop = 50 * (enter(p, 0, .25) - 1);
    c.save();
    c.translate(270, 373 + drop);
    box(-162, -26, 324, 167, 18, "#de8e43");
    box(-162, -32, 324, 167, 18, linear(0, -20, 0, 140, "#b5500f", "#ffe3a5", "#ffc886"));
    box(-142, 14, 284, 105, 12, linear(0, 0, 0, 119, "#3661aa", "#a6dcff"));
    for (let i = -3; i <= 3; i++) {
      box(i * 52 - 26, -91, 52, 91, 17, i % 2
        ? linear(0, -91, 0, 0, "#ffc671", orange, "#bf3903")
        : linear(0, -91, 0, 0, "#ffffff", "#ffefcf", "#dfaf7c"));
    }
    c.restore();
    for (const side of [-1, 1]) star(270 + 184 * side, 460 - 48 * Math.sin(p * Math.PI), 19, orange);
    mascot(c, b, p, orange, 270, 1.26, true);
    return;
  }
  if (buy || grid) {
    const x = buy ? 405 : 135;
    glow(540 - x, 818, 207, 28, "#67321177");
    glow(x, 848, 164, 26, "#633a2270");
    phone(c, b, buy ? "checkout" : "grid", p, orange, ink);
    mascot(c, b, p, orange, x, buy ? -.72 : .72);
    return;
  }
  const products: Product[] = [];
  if (/อีบุ๊?ก|อีบุ๊?ค|e-?book/iu.test(copy)) products.push("book");
  if (/เทมเพลต|เทมเพลท|template/iu.test(copy)) products.push("template");
  if (/คอร์ส|หลักสูตร|course/iu.test(copy)) products.push("course");
  if (products.length) {
    glow(270, 848, 207, 35, "#633a2270");
    products.forEach((kind, i) => {
      const pos = i - (products.length - 1) / 2;
      const open = enter(p, .055 * i, .31);
      const focus = Math.exp(-(((p - (.23 + .24 * i)) / .14) ** 2));
      const size = (products.length === 1 ? 1.8 : 1.13) + .12 * focus;
      c.save();
      c.translate(270 + pos * (106 + 56 * open), 385 + 65 * Math.abs(pos) + 64 * (1 - open) - 21 * focus);
      glow(0, 84, 83, 10, "#85451b42");
      c.rotate(pos * (.19 + .25 * (1 - open)) + .035 * Math.sin(turn * p + i));
      c.scale(size, size);
      product(c, b, kind, orange);
      c.restore();
    });
    mascot(c, b, p, orange, 270, 1.06, true);
    return;
  }
  if (!isFirstLookText() && !SHOP_WORDS.test(copy)) return plainScene(c, b, p, orange, ink, plain ? plain.thing : plainThing(copy), plain?.q);
  glow(275, 742, 280, 72, "#80563375");
  glow(225, 849, 207, 35, "#633a2270");
  phone(c, b, "link", p, orange, ink);
  phone(c, b, "shop", p, orange, ink);
  // Carry the shop link to the second screen, then hold the connection.
  const reach = enter(p, .11, .24);
  c.save();
  c.translate(185, 493);
  c.scale(.68 + .60 * reach, .8 + .2 * reach);
  for (const [color, width] of [["#fffbef", 20], [orange, 11]] as const) {
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(40, -53, 102, -16);
    stroke(color, width);
    line(color, width, 95, -43, 105, -14, 75, -10);
  }
  c.restore();
  mascot(c, b, p, orange, 218, 1);
}

const WHOLE_SCENE = /ขายไฟล์|ไฟล์ดิจิทัล|digital files?|เปิดจอง|จองบริการ|bookings?|เปิดร้าน|เริ่มขาย|launch (?:a |your )?shop|อีบุ๊?[กค]|e-?book|เทมเพล[ตท]|template|คอร์ส|หลักสูตร|course|ลูกค้า.*(?:เปิดดู|กดดู|กดเข้า|เข้ามา|เห็น)|ลิง[กค]์|link/iu;

/** Lines that are said one after another: the phone shows what each one is about while it is heard. */
function shopTurns(c: Canvas, b: Brushes, t: number, at: number[], total: number, orange: string, ink: string, items: string[]) {
  const whole = items.join(" ");
  const named = items.map((item) => shopScreen(item) ?? (WHOLE_SCENE.test(item) ? "scene" as const : undefined));
  if (/(?:bio|ไบโอ|โปรไฟล์)/iu.test(whole) && /ลิงก์|ลิงค์|link/iu.test(whole) || !named.some((name) => name && name !== "scene")) {
    // Each question has its own picture, from the moment it is asked. A line with none keeps the one that is up.
    const things: (Plain | undefined)[] = [];
    items.forEach((item, i) => things.push(plainThing(item) ?? things[i - 1]));
    const line = Math.max(0, at.findLastIndex((from, i) => i < items.length && from <= t));
    let from = line, to = line + 1;
    while (from && things[from - 1] === things[line]) from--;
    while (to < items.length && things[to] === things[line]) to++;
    const start = from ? at[from] : 0;
    shopScene(c, b, t / total, orange, ink, whole, { thing: things[line], q: from || to < items.length ? (t - start) / Math.max(.1, (to < items.length ? at[to] : total) - start) : t / total });
    return;
  }
  // A line that names nothing keeps the picture that is up.
  const shows = named.map((name, i) => name ?? named.slice(0, i).findLast(Boolean) ?? named.find(Boolean)!);
  const scenes: { from: number; to: number }[] = [];
  shows.forEach((show, i) => {
    if (i && (show === "scene") === (shows[i - 1] === "scene")) scenes[scenes.length - 1].to = i + 1;
    else scenes.push({ from: i, to: i + 1 });
  });
  const start = (i: number) => i ? at[i] : 0;
  const tags = priceTags(items);
  const drawScene = ({ from, to }: { from: number; to: number }) => {
    const p = clamp((t - start(from)) / ((to < items.length ? at[to] : total) - start(from)));
    if (shows[from] === "scene") return shopScene(c, b, p, orange, ink, items.slice(from, to).join(" "));
    const pays = ["slip", "qr", "checkout"].includes(shows[from]);
    const x = pays ? 405 : 135;
    c.fillStyle = b.linear(0, 280, 0, 940, "#eedbc000", "#eedbc09a", "#e8d7c3", "#fcf3e800");
    c.fillRect(0, 280, 540, 680);
    b.glow(225, 510, 430, 370, "#fffdf3");
    b.glow(540 - x, 818, 207, 28, "#67321177");
    b.glow(x, 848, 164, 26, "#633a2270");
    // The picture stays up over several lines; its tag follows the one being heard.
    const tagAt = (up: number) => {
      let line = up, changed = up;
      while (line + 1 < to && shows[line + 1] === shows[up] && t >= at[line + 1]) {
        line += 1;
        if (tags[line].amount !== tags[line - 1].amount || tags[line].sign !== tags[line - 1].sign) changed = line;
      }
      return { ...tags[line], ...(changed > up ? { before: tags[changed - 1], since: t - at[changed] } : {}) };
    };
    const screen = (i: number) => {
      const show = shows[i] as ShopScreen;
      const next = shows.findIndex((other, j) => j > i && other !== show);
      const local = t - start(i), length = (next > 0 ? at[next] : total) - start(i);
      if (show === "grid") productGrid(c, b, clamp(local / length), orange);
      else if (show === "checkout") checkout(c, b, clamp(local / length), orange);
      else paintShopScreen(c, b, show, local, orange, tagAt(i), (kind, px, py, scale, tilt = 0) => {
        c.save();
        c.translate(px, py);
        c.rotate(tilt);
        c.scale(scale, scale);
        product(c, b, kind, orange);
        c.restore();
      });
    };
    phone(c, b, "link", clamp((t - start(from)) * .46), orange, ink, {
      side: pays ? -1 : 1,
      paint: () => {
        let current = from;
        for (let i = from + 1; i < to; i++) if (t >= at[i] && shows[i] !== shows[current]) current = i;
        const before = shows.slice(from, current).findLastIndex((show) => show !== shows[current]);
        let first = from + before;
        while (first > from && shows[first - 1] === shows[first]) first--;
        const slide = before < 0 ? 1 : enter(t, at[current], .4);
        for (const [i, dx] of slide < 1 ? [[first, -188 * slide], [current, 188 * (1 - slide)]] : [[current, 0]]) {
          c.save();
          c.translate(dx, 0);
          screen(i);
          c.restore();
        }
      },
    });
    mascot(c, b, p, orange, x, pays ? -.72 : .72);
  };
  const current = scenes.findLast(({ from }) => t >= start(from)) ?? scenes[0];
  const change = current.from ? clamp((t - at[current.from]) / .18) : 1;
  if (change < 1) drawScene(scenes[scenes.indexOf(current) - 1]);
  c.save();
  c.globalAlpha *= change;
  drawScene(current);
  c.restore();
}

function expertScene(c: Canvas, b: Brushes, p: number, violet: string, blue: string, config?: MotionTemplateConfig, titleAbove = false, durationMs?: number) {
  const { linear, radial, box, oval, stroke, line, glow, star, fill } = b;
  const phase = turn * p;
  const open = enter(p, 0, .24);
  const frost = linear(70, 355, 460, 560, violet, "#e7eaff", blue);
  glow(90, 485, 490, 435, violet + "bc");
  glow(466, 513, 468, 399, "#244dffc9");
  glow(458, 545, 260, 242, blue + "8f");
  for (let i = 0; i < 136; i++) {
    const x = (193 * i) % 541, y = (i * i * 29 + 171 * i) % 961;
    oval(x, y, .85, .85, i % 4 ? "#ccedff31" : "#d5eeff86");
  }
  // Diffuse ribbons and fine caustics pass behind the glass.
  for (let i = 0; i < 8; i++) {
    const dy = Math.sin(phase * .7 + i) * 16;
    c.beginPath();
    c.moveTo(-40, 540 + i * 43);
    c.bezierCurveTo(130, 340 + i * 88 + dy, 337, 248 + i * 70, 577, 353 + i * 30 + dy);
    stroke(i < 4 ? "#ac9bff19" : "#65d8ff14", 30);
    stroke(frost, i % 3 ? .55 : 1.2);
  }
  for (const [x, y] of [[26, 461], [493, 308], [132, 782], [509, 596]]) {
    const r = 8 + 4 * Math.cos(phase + x);
    glow(x, y, r * 3, r * 3, "#74e5ffc4");
    star(x, y, r, "#efffff");
  }

  function glass(x: number, y: number, w: number, h: number, r: number, active: number) {
    box(x, y + 8, w, h, r, "#05082457");
    box(x, y, w, h, r, linear(x, y, x + w * .45, y + h, "#878bc0a8", "#1c204dce", "#101432eb", "#151f44ef"));
    stroke(linear(x, y, x + w, y + h, "#f2f3ffda", "#acaff95c", "#565a9860", "#9fe6ffbc"), 1.6);
    c.save();
    c.clip();
    glow(x + w * .25, y, w * .8, h * .47, "#ffffff1f");
    c.globalAlpha = active;
    glow(x + w / 2, y + h * .55, w * .67, h * .77, blue + "63");
    c.restore();
  }
  if (config?.props?.listStyle && config.props.items?.length) {
    paintExpertSteps(c, b, glass, config, p, { violet, blue, titleAbove, durationMs });
    return;
  }

  c.save();
  c.translate(0, 27 * (1 - open));
  glass(42, 297, 456, 322, 35, .08);
  glow(236, 450, 194, 159, violet + "69");
  glow(307, 455, 136, 140, blue + "45");
  // Equaliser motif, deliberately unlabelled. No percentage or elapsed-time claim.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      const x = 270 + side * (108 + i * 8);
      const pulse = Math.sin(i * 1.9 + 3 * phase + side) ** 2;
      const h = 3 + open * (6 + 37 * pulse) * Math.sin((i + 1) * Math.PI / 13);
      box(x - 2, 458 - h, 4, h * 2, 2, side < 0 ? "#bfafff" : "#8eeaff");
    }
  }
  c.translate(270, 458);
  c.scale(.85 + .15 * open, .85 + .15 * open);
  const rim = linear(-98, -38, 97, 25, violet, "#c2cfff", blue);
  for (let i = 0; i < 84; i++) {
    const a = i * turn / 84;
    const r = i % 7 === 0 ? 119 : 114;
    if (Math.abs(Math.sin(a)) < .39) continue;
    line("#cad9ff90", 1, Math.cos(a) * 109, Math.sin(a) * 109, Math.cos(a) * r, Math.sin(a) * r);
  }
  oval(0, 0, 97, 97, radial(0, -33, 133, "#383771", "#171c46ee", "#202858c0"));
  stroke(rim, 8);
  const glint = -2.2 + p * 3;
  glow(97 * Math.cos(glint), 97 * Math.sin(glint), 30, 30, "#bbffffc9");
  star(97 * Math.cos(glint), 97 * Math.sin(glint), 10, "#ffffff");

  // Suspended studio microphone, with a machined grille and chromed yoke.
  const chrome = linear(-48, 0, 47, 0, "#7881d7", "#f8faff", "#abb5f7", "#e6fbff", "#509cda");
  line(chrome, 9, 0, 43, 0, 63);
  line(chrome, 9, -21, 64, 21, 64);
  c.beginPath();
  c.moveTo(-46, -13);
  c.lineTo(-46, -2);
  c.arc(0, -2, 46, Math.PI, 0, true);
  c.lineTo(46, -13);
  stroke(chrome, 9);
  box(-32, -68, 64, 98, 32, linear(-32, 0, 32, 0, "#7671dc", "#f6faff", "#bad5ff", "#7284dd", "#6bd5ff"));
  stroke("#f2ffffac", 1.6);
  c.save();
  c.clip();
  for (let i = -43; i <= -7; i += 12) {
    line("#272454", 5, -34, i, -14, i);
    line("#272454", 5, 14, i, 34, i);
  }
  c.restore();
  oval(0, 10, 4, 4, "#f0ffff");
  c.restore();

  // Each tile lights in sequence as the treatment moves from script to voice to film.
  for (let i = 0; i < 3; i++) {
    const active = Math.exp(-(((p - (.19 + .31 * i)) / .16) ** 2));
    const x = 114 + i * 156, y = 694 + 30 * (1 - enter(p, .025 * i, .25)) - 5 * active;
    glass(x - 72, y - 58, 144, 116, 23, active);
    c.save();
    c.translate(x, y - 3);
    const icon = linear(-24, -24, 25, 24, "#b49afa", "#f5faff", "#71dcff");
    if (i === 0) {
      box(-21, -27, 42, 54, 6, "#121d3c44");
      stroke(icon, 3.4);
      for (let j = -1; j <= 1; j++) line(icon, 3, -11, 11 * j, j === 1 ? 2 : 11, 11 * j);
    } else if (i === 1) {
      for (let j = -3; j <= 3; j++) {
        const h = 8 + (3 - Math.abs(j)) * 6 + 5 * Math.sin(j * 2 + phase * 2);
        line(icon, 4.4, j * 9, -h, j * 9, h);
      }
    } else {
      box(-30, -22, 60, 44, 7, "#121d3c44");
      stroke(icon, 3.4);
      for (const side of [-1, 1]) {
        for (let j = -1; j <= 1; j++) box(side * 23 - 2, j * 11 - 2, 4, 4, 1, icon);
      }
      c.beginPath();
      c.moveTo(-7, -11);
      c.lineTo(11, 0);
      c.lineTo(-7, 11);
      fill(icon);
    }
    c.globalAlpha = .25 + .75 * active;
    line(blue, 2.5, -16, 43, 16, 43);
    c.restore();
  }
}

function headline(c: Canvas, b: Brushes, config: MotionTemplateConfig, shop: boolean, p: number, durationMs?: number) {
  const props = config.props ?? config, firstLook = isFirstLookText();
  const spoken = props.listStyle ? shop ? [props.title, ...props.items ?? []].filter((line): line is string => !!line) : [] : null;
  const title = spoken ? props.title || spoken[0] : props.title || props.headerText || props.subtitle || props.items?.[0];
  if (!title) return;
  // A short, complete question can be split between the title and subtitle slots.
  const full = spoken ? undefined : props.subtitle?.trim();
  const text = (full && full.startsWith(title) && full.length <= 80 ? full : title).trim();
  const family = config.brandCi?.fontFamily || "Kanit";
  const font = (size: number) => `800 ${size}px "${family}", "Kanit", "Noto Sans Thai", sans-serif`;
  c.font = font(48);
  const width = (s: string) => c.measureText(s).width;
  const split = (text: string) => {
    let lines = [text];
    if (width(text) <= 442) return lines;
    let best = Infinity;
    for (const i of motionTextBoundaries(text)) {
      const a = text.slice(0, i).trim(), z = text.slice(i).trim();
      if (!a || !z) continue;
      // Keep a short Thai verb or preposition with the phrase it introduces.
      const orphan = /\s(?:รับ|ใน|กับ|ที่|และ|หรือ|ให้|จาก|ของ)$/u.test(a);
      const torn = !firstLook && (/(?:ใน|กับ|ที่|และ|หรือ|ให้|จาก|ของ|ไม่|การ|ความ|[0-9๐-๙])$/u.test(a) || /^(?:ๆ|นี้|นั้น|ครับ|ค่ะ|คะ|ไหม)/u.test(z));
      const score = Math.max(width(a), width(z)) + (torn ? 300 : 0) + (orphan || !/\s/u.test(text.slice(i - 1, i + 1)) ? 100 : 0);
      if (score < best) {
        lines = [a, z];
        best = score;
      }
    }
    return lines;
  };
  if (spoken && spoken.length > 1) {
    const clock = motionClock(config, spoken.length, durationMs);
    let rows = spoken.flatMap((line, i) => split(line).map((words) => ({ words, i })));
    // Four lines reach the top edge. A line that fits when it is a little smaller stays whole.
    const full = !firstLook && rows.length > 3;
    if (full) rows = spoken.flatMap((line, i) => (width(line) <= 462 * 48 / 38 ? [line] : split(line)).map((words) => ({ words, i })));
    const step = rows.length === 2 ? 71 : Math.min(56, (full ? 144 : 170) / (rows.length - 1));
    c.textAlign = "center";
    c.textBaseline = "alphabetic";
    rows.forEach(({ words, i }, row) => {
      const last = i === spoken.length - 1;
      const largest = rows.length === 2 ? last ? 60 : 48 : Math.min(last ? 48 : 42, step * .84);
      c.font = font(48);
      c.font = font(Math.min(largest, 48 * 462 / width(words)));
      c.fillStyle = last ? "#c54508" : "#351d12";
      const shown = i ? enter(p * clock.total, clock.at[i], .3) : 1;
      c.save();
      c.globalAlpha *= shown;
      c.fillText(words, 270, 224 - step * (rows.length - 1 - row) + 14 * (1 - shown), 462);
      c.restore();
    });
    return;
  }
  let lines = split(text);
  let sizes = lines.map((s, i) => Math.min(i ? 60 : 48, 48 * 462 / width(s)));
  let first = lines.length === 1 ? 190 : 153, step = 71;
  if (!firstLook && Math.min(...sizes) < 33) {
    // A long heading is set on three lines before it gets too small.
    const set = breakLines(text, width, { width: 462, height: 156, max: 48, lines: 3, leading: 1.24 });
    if (set.size > Math.min(...sizes)) {
      lines = set.lines;
      sizes = lines.map(() => set.size);
      step = set.size * 1.24;
      first = 224 - step * (lines.length - 1);
    }
  }
  c.textAlign = "center";
  c.textBaseline = "alphabetic";
  lines.forEach((s, i) => {
    const highlight = i > 0 && i === lines.length - 1;
    c.font = font(sizes[i]);
    c.fillStyle = shop
      ? highlight ? "#c54508" : "#351d12"
      : highlight ? b.linear(75, 0, 465, 0, "#b7acff", "#97ddff", "#5cd6ff") : "#fcfcff";
    const y = first + i * step + 12 * (1 - enter(p, 0, .15));
    c.fillText(s, 270, y, 462);
  });
}

export function paintStudyBento(
  ctx: CanvasRenderingContext2D,
  config: MotionTemplateConfig,
  p: number,
  suppress: boolean,
  durationMs?: number,
): void {
  const brand = config.brandCi;
  const shop = brand?.study === "shop";
  const b = brushes(ctx);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Preserve the study's title contrast even if the generic direction supplies
  // a dark product palette or a light editorial background.
  const bg = brand?.backgroundColor ?? (shop ? "#fdf6ec" : "#070913");
  const lightness = .299 * parseInt(bg.slice(1, 3), 16) + .587 * parseInt(bg.slice(3, 5), 16) + .114 * parseInt(bg.slice(5), 16);
  const palette = (shop ? lightness > 224 : lightness < 64) ? brand : undefined;
  ctx.fillStyle = palette?.backgroundColor ?? (shop ? "#fdf6ec" : "#070913");
  ctx.fillRect(0, 0, 540, 960);
  if (shop) {
    const props = config.props ?? config;
    const copy = props.subtitle || props.title || props.items?.join(" ") || props.headerText || "";
    const orange = palette?.primaryColor ?? "#f97316", ink = palette?.accentColor ?? "#1f2937";
    if (props.listStyle && props.items?.length) {
      const extra = props.title ? 1 : 0;
      const clock = motionClock(config, props.items.length + extra, durationMs);
      shopTurns(ctx, b, p * clock.total, clock.at.slice(extra), clock.total, orange, ink, props.items);
    } else shopScene(ctx, b, p, orange, ink, copy);
  } else {
    expertScene(ctx, b, p, palette?.primaryColor ?? "#8b5cf6", palette?.accentColor ?? "#38bdf8", config, suppress, durationMs);
  }
  if (!suppress) headline(ctx, b, config, shop, p, durationMs);
  ctx.restore();
}
