import { spokenMoney, type PriceTag } from "../lib/spoken-price";
import { remindedText } from "./object-art";
import { pictureWords } from "./picture-words";
import type { Brushes } from "./study-bento";

/** What the phone shows while a phrase is said. */
export type ShopScreen = "slip" | "qr" | "checkout" | "price" | "photo" | "grid";

const SCREENS: readonly (readonly [ShopScreen, RegExp])[] = [
  ["slip", /สลิป|หลักฐาน(?:การ)?โอน|ใบเสร็จ|slip(?!p)|receipt/iu],
  ["qr", /สแกน|คิวอาร์|\bqr|พร้อมเพย์|promptpay|โอน(?:เงิน|จ่าย|ผ่าน|เข้า|มา)/iu],
  ["checkout", /สั่งซื้อ|กดซื้อ|ชำระเงิน|จ่ายเงิน|(?:ลูกค้า|กด)จ่าย|ตะกร้า|เช็กเอาต์|checkout|placeorder/iu],
  ["price", /ราคา|บาท|฿|ลดเหลือ|ส่วนลด/u],
  ["photo", /(?:รูป|ภาพ)(?:สินค้า|ของ)|(?:เลือก|ใส่|อัป(?:โหลด)?|ลง|เพิ่ม|ถ่าย|แนบ)(?:รูป|ภาพ)/u],
  ["grid", /รวมสินค้า|(?:เพิ่ม|ลง|ใส่|จัด|วาง)สินค้า|หน้าร้าน|หน้าเดียว|catalog|storefront/iu],
];
export function shopScreen(phrase: string): ShopScreen | undefined {
  const words = pictureWords(remindedText(phrase));
  return SCREENS.find(([screen, named]) => named.test(words) || screen === "price" && spokenMoney(words).length > 0)?.[0];
}

type Canvas = CanvasRenderingContext2D;
type Draw = (kind: "book" | "template" | "course" | "bag", x: number, y: number, scale: number, turn?: number) => void;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const ease = (t: number, start: number, span: number) => 1 - (1 - clamp((t - start) / span)) ** 4;
/** Passes its end a little and settles. */
const pop = (t: number, start: number, span = .4) => {
  const k = clamp((t - start) / span);
  return k <= 0 ? 0 : 1 + 2.4 * (k - 1) ** 3 + 1.4 * (k - 1) ** 2;
};

/** The tag of the line being heard. After a change: what stood there before and the seconds since. */
export type ShownTag = PriceTag & { before?: PriceTag; since?: number };

/** Paints one screen of the shop's phone, 188 × 372 around its middle. `t`: seconds since it came up. */
export function paintShopScreen(
  c: Canvas, b: Brushes, kind: Exclude<ShopScreen, "grid" | "checkout">, t: number, orange: string, tag: ShownTag, product: Draw,
): void {
  const { box, oval, line, linear, stroke, fill, glow, star } = b;
  const tick = (x: number, y: number, r: number, color: string, k: number) => {
    if (k <= 0) return;
    c.save();
    c.translate(x, y);
    c.scale(k, k);
    oval(0, 0, r, r, color);
    stroke("#ffffff", r * .16);
    line("#ffffff", r * .24, -r * .42, r * .02, -r * .1, r * .34, r * .46, -r * .32);
    c.restore();
  };
  const button = (press: number, icon: () => void) => {
    box(-74, 91, 148, 46, 23, "#ad3b04");
    c.save();
    c.translate(0, 5 * press);
    box(-74, 85, 148, 46, 23, linear(0, 85, 0, 131, "#ff993b", orange, "#e65306"));
    c.translate(0, 108);
    icon();
    c.restore();
  };

  if (kind === "photo") {
    const picked = pop(t, .5);
    box(-80, -146, 160, 160, 16, "#fff6e6");
    c.save();
    c.setLineDash([7, 6]);
    stroke("#e4b981", 2.4);
    c.restore();
    line("#dba566", 4, -30, -42, -8, -74, 6, -56, 15, -66, 32, -42);
    oval(17, -88, 7, 7, "#dba566");
    if (picked > 0) {
      c.save();
      c.translate(0, -66);
      c.scale(.55 + .45 * picked, .55 + .45 * picked);
      box(-80, -80, 160, 160, 16, linear(-60, -80, 50, 80, "#fff0d6", "#ffd9a1", "#ffc47c"));
      stroke(orange, 4);
      glow(0, 62, 62, 10, "#93502383");
      product("bag", 0, 4, 1.16, -.05);
      c.restore();
      star(66, -132, 13 * picked, orange);
    }
    (["book", "template", "bag"] as const).forEach((thing, i) => {
      const x = (i - 1) * 54, mine = i === 2 ? clamp(picked) : 0;
      box(x - 23, 30, 46, 50, 9, i % 2 ? "#ffe6c8" : "#e2ebff");
      stroke(mine ? orange : "#f0dfc8", mine ? 4 : 1.5);
      product(thing, x, 56, .34);
    });
    tick(74, 32, 12, "#1fa463", picked);
    button(0, () => { line("#fffdf4", 4.6, 0, 11, 0, -10); line("#fffdf4", 4.6, -9, -1, 0, -10, 9, -1); });
  } else if (kind === "price") {
    box(-80, -146, 160, 116, 16, linear(-60, -146, 50, -30, "#fff0d6", "#ffd9a1", "#ffc47c"));
    glow(0, -42, 54, 8, "#93502383");
    product("bag", 0, -84, .86);
    const drop = pop(t, .08, .5), swing = .16 * Math.exp(-2.1 * t) * Math.cos(6.4 * t);
    // A new amount is on the other side of the tag: it turns over as the amount is said.
    const turned = tag.before ? clamp((tag.since ?? 1) / .34) : 1, { amount, sign } = turned < .5 ? tag.before! : tag;
    const flip = Math.max(.04, Math.abs(Math.cos(Math.PI * turned))), bump = 1 + .1 * Math.sin(Math.PI * clamp(((tag.since ?? 1) - .12) / .4)) * (tag.before ? 1 : 0);
    c.save();
    c.translate(0, -58);
    c.rotate(swing);
    line("#8c4a1c", 3, 0, 0, 0, 40);
    c.translate(0, 34);
    c.scale((.6 + .4 * drop) * bump * flip, (.6 + .4 * drop) * bump);
    // A swing tag: cut corners, a metal eyelet and the amount only when it is said.
    for (const [dy, ink] of [[6, "#a83b06"], [0, linear(-70, 0, 70, 118, "#ffa84a", orange, "#e4560a")]] as const) {
      c.beginPath();
      c.moveTo(-34, dy);
      c.lineTo(34, dy);
      c.quadraticCurveTo(42, dy, 48, 7 + dy);
      c.lineTo(80, 38 + dy);
      c.lineTo(80, 108 + dy);
      c.quadraticCurveTo(80, 120 + dy, 68, 120 + dy);
      c.lineTo(-68, 120 + dy);
      c.quadraticCurveTo(-80, 120 + dy, -80, 108 + dy);
      c.lineTo(-80, 38 + dy);
      c.lineTo(-48, 7 + dy);
      c.quadraticCurveTo(-42, dy, -34, dy);
      fill(ink);
    }
    oval(0, 17, 8, 8, "#fff7ea");
    stroke("#8c4a1c", 2.5);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = "#fffdf4";
    const print = (text: string, y: number, most: number) => {
      c.font = `800 ${most}px "Kanit", "Noto Sans Thai", sans-serif`;
      const size = most * Math.min(1, 136 / c.measureText(text).width);
      c.font = `800 ${size}px "Kanit", "Noto Sans Thai", sans-serif`;
      c.fillText(text, 0, y);
    };
    c.font = '800 46px "Kanit", "Noto Sans Thai", sans-serif';
    const words = amount.split(" "), cut = Math.max(1, words.findIndex((word) => /[0-9๐-๙]/u.test(word)));
    if (!amount) {
      // Money without a sign of its own gets the shop's star.
      if (sign) print(sign, 75, 78);
      else star(0, 76, 30, "#fffdf4");
    } else if (words.length > 1 && c.measureText(amount).width > 250) {
      const led = /[0-9๐-๙]/u.test(words[0]);
      print(words.slice(0, cut).join(" "), 58, led ? 40 : 26);
      print(words.slice(cut).join(" "), 94, led ? 26 : 38);
    } else print(amount, 75, 46);
    c.restore();
    star(70, -20, 11 * drop, "#ffcf6e");
  } else if (kind === "qr") {
    box(-80, -146, 160, 176, 18, "#eddcc4");
    box(-80, -150, 160, 176, 18, "#ffffff");
    const cell = 6, left = -63, top = -125;
    c.fillStyle = "#17233d";
    for (let row = 0; row < 21; row++) for (let col = 0; col < 21; col++) {
      const corner = (row < 8 && (col < 8 || col > 12)) || (row > 12 && col < 8);
      const middle = Math.abs(row - 10) < 3 && Math.abs(col - 10) < 3;
      if (!corner && !middle && (row * 7 + col * 13 + row * col * 5 + (row ^ col) * 3) % 7 < 3.4) {
        c.fillRect(left + col * cell, top + row * cell, cell + .3, cell + .3);
      }
    }
    for (const [x, y] of [[left, top], [left + 14 * cell, top], [left, top + 14 * cell]]) {
      box(x, y, 42, 42, 9, "#17233d");
      box(x + 6, y + 6, 30, 30, 5, "#ffffff");
      box(x + 12, y + 12, 18, 18, 4, orange);
    }
    box(-14, -76, 28, 28, 8, orange);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = "#ffffff";
    c.font = '800 21px "Kanit", "Noto Sans Thai", sans-serif';
    if (tag.sign) c.fillText(tag.sign, 0, -61);
    else star(0, -62, 11, "#ffffff");
    // The camera's frame closes in and its light runs over the code.
    const near = 1 + .16 * (1 - ease(t, .05, .4));
    c.save();
    c.translate(0, -62);
    c.scale(near, near);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) line("#1f6fe5", 6, sx * 76, sy * 48, sx * 76, sy * 76, sx * 48, sy * 76);
    const beam = -66 + 132 * (.5 - .5 * Math.cos(t * 3.1));
    c.fillStyle = linear(0, beam - 26, 0, beam, "#1f6fe500", "#1f6fe54d");
    c.fillRect(-70, beam - 26, 140, 26);
    line("#1f6fe5", 3.4, -70, beam, 70, beam);
    c.restore();
    button(0, () => {
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) line("#fffdf4", 3.8, sx * 13, sy * 5, sx * 13, sy * 12, sx * 6, sy * 12);
      line("#fffdf4", 3.8, -15, 0, 15, 0);
    });
  } else {
    const rise = ease(t, .05, .5), done = pop(t, .42);
    const press = Math.exp(-(((t - 1) / .11) ** 2)), sent = Math.sin(Math.PI * clamp((t - 1.02) / .7));
    c.save();
    c.translate(0, 190 * (1 - rise) - 7 * sent);
    // Paper with a torn foot, lines without made-up figures, and the small code every slip has.
    for (const [dy, ink] of [[7, "#c9ad8b88"], [0, "#ffffff"]] as const) {
      c.beginPath();
      c.moveTo(-68, -132 + dy);
      c.quadraticCurveTo(-68, -146 + dy, -54, -146 + dy);
      c.lineTo(54, -146 + dy);
      c.quadraticCurveTo(68, -146 + dy, 68, -132 + dy);
      c.lineTo(68, 58 + dy);
      for (let i = 0; i < 8; i++) {
        c.lineTo(68 - 17 * i - 8.5, 68 + dy);
        c.lineTo(68 - 17 * (i + 1), 58 + dy);
      }
      c.closePath();
      fill(ink);
    }
    box(-68, -146, 136, 8, 4, "#1fa463");
    glow(0, -96, 46, 46, "#1fa46338");
    box(-39, -56, 78, 11, 5.5, "#1f3b2d");
    box(-25, -38, 50, 7, 3.5, "#cfd8d2");
    c.save();
    c.setLineDash([5, 5]);
    line("#cfd8d2", 2, -54, -20, 54, -20);
    c.restore();
    for (const [y, w] of [[-6, 40], [12, 30], [30, 36]] as const) {
      box(-52, y, 26, 7, 3.5, "#dde4df");
      if (y < 0) box(52 - w, y, w, 7, 3.5, "#8fa499");
    }
    c.fillStyle = "#1f3b2d";
    for (let i = 0; i < 49; i++) {
      const row = Math.floor(i / 7), col = i % 7;
      const corner = (row < 3 && (col < 3 || col > 3)) || (row > 3 && col < 3);
      if (!corner && (row * 5 + col * 3 + row * col) % 4 < 2) c.fillRect(16 + col * 5.2, 9 + row * 5.2, 5.4, 5.4);
    }
    for (const [x, y] of [[16, 9], [36.8, 9], [16, 29.8]]) {
      box(x, y, 15.6, 15.6, 3, "#1f3b2d");
      box(x + 3, y + 3, 9.6, 9.6, 1.6, "#ffffff");
      box(x + 5.3, y + 5.3, 5, 5, 1, "#1f3b2d");
    }
    tick(0, -96, 29, "#1fa463", done);
    c.restore();
    button(press, () => {
      c.translate(20 * sent, -8 * sent);
      c.beginPath();
      c.moveTo(-15, -2);
      c.lineTo(17, -13);
      c.lineTo(6, 14);
      c.lineTo(0, 3);
      c.closePath();
      fill("#fffdf4");
      line(orange, 2.4, 0, 3, 16, -12);
    });
  }
}
