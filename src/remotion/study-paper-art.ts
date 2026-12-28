import { isFirstLookText } from "../lib/look";
import type { SpokenClock } from "../lib/thai-clock";
import { pictureWords } from "./picture-words";

type Surface = CanvasRenderingContext2D;
type Paint = string | CanvasGradient;
const ink = "#141313";
const tau = Math.PI * 2;

const CLUES = {
  footprint: /รอย(?:เท้า|รองเท้า)/u,
  fingerprint: /(?:ลาย|รอย)(?:พิมพ์)?นิ้ว/u,
  padlock: /แม่กุญแจ/u,
  key: /กุญแจ(?!สำคัญ|มือ|ซอล|เสียง)/u,
  cctv: /กล้องวงจรปิด|กล้องหน้าบ้าน|CCTV/iu,
  camera: /(?<!ข้าว|ส่อง)กล้อง(?!จุลทรรศน์|·|ส่อง|ดูดาว|ผ่าตัด)/u,
  photo: /รูปถ่าย|ภาพถ่าย|รูปเก่า|ภาพเก่า|รูปภาพ|รูปหนึ่งใบ/u,
  phone: /โทรศัพท์|มือถือ|สมาร์[ตท]โฟน/u,
  map: /แผนที่/u,
  receipt: /ใบเสร็จ|สลิป|บิล(?!เลียด|ลี่|บอร์ด|ด์)/u,
  ticket: /ตั๋ว/u,
  email: /อีเมล|e-?mail/iu,
  letter: /จดหมาย|โน้ต(?!บุ๊)|(?<!ถุง|แก้ว|หลอด|กล่อง|จาน|ลัง)กระดาษ(?!ทิชชู|ชำระ|ทราย|ฟอยล์|ห่อ|เช็ด|ลัง)|ซองเอกสาร|ลายมือ/u,
  book: /(?<!ห้อง)สมุด|ไดอารี|บันทึก(?!เสียง|ภาพ|วิดีโอ|หน้าจอ|สถิติ|การประชุม)|หนังสือ(?!เดินทาง|พิมพ์)/u,
  watch: /นาฬิกา/u,
  wallet: /กระเป๋า(?:เงิน|สตางค์|ตัง)|เงินสด|ธนบัตร/u,
  bag: /กระเป๋า(?!หนัก|ฉีก|แบน|แห้ง|รถ|กางเกง|เสื้อ|ปัสสาวะ)/u,
  glasses: /แว่น(?:ตา|กันแดด|ดำ)?(?!ขยาย)/u,
  magnifier: /แว่นขยาย/u,
  ring: /แหวน/u,
  cup: /แก้ว(?:น้ำ|กาแฟ|ชา)?(?!ว|ตา|หู)|ถ้วย/u,
  shoe: /รองเท้า/u,
  hat: /หมวก/u,
  umbrella: /ร่ม(?!รื่น|เงา|เย็น|ไม้|โพธิ์|ชูชีพ)/u,
  box: /(?<!ข้าว|นม)กล่อง(?!ข้าว|อาหาร|นม)/u,
  door: /ประตู(?!น้ำ|ชัย)/u,
  car: /รถยนต์|รถเก๋ง|รถ(?:สี|คัน|ตู้|กระบะ)|ป้ายทะเบียน|รอยล้อ/u,
  candle: /เทียน(?!ไข้)/u,
  bottle: /ขวด/u,
  flower: /ดอกไม้|ดอกกุหลาบ/u,
} as const;
/** Clues a clip from before looks were numbered shows as a numbered marker. */
const NEW_CLUES = {
  /** A phone at work, not one that was found broken. */
  call: /(?<![a-z])SMS(?![a-z])|โทร(?=แจ้ง|หา|เข้า|มา|กลับ|สาย(?:ด่วน)?\s*\d)|เบอร์โทร/iu,
  feather: /ขนนก/u,
  window: /หน้าต่าง(?!แอป|โปรแกรม|บราว)/u,
} as const;
export type ClueKind = keyof typeof CLUES | keyof typeof NEW_CLUES;

/** The object a clue names, or null when it names none we can draw truthfully. */
export function clueKind(copy: string): ClueKind | null {
  const text = pictureWords(copy);
  const absent = text.search(/ไม่(?:พบ|มี|เจอ|เห็น|ใช่|ทิ้ง|เหลือ)|ไร้|ปราศจาก/u);
  const known: Partial<Record<ClueKind, RegExp>> = isFirstLookText() ? CLUES : { ...CLUES, ...NEW_CLUES };
  const found = (Object.keys(known) as ClueKind[])
    .map(kind => ({ kind, at: text.search(known[kind]!) }))
    .filter(({ at }) => at >= 0 && (absent < 0 || at < absent))
    .sort((a, b) => a.at - b.at);
  return found[0]?.kind ?? null;
}

function tools(ctx: Surface) {
  const trace = (d: string) => typeof Path2D === "undefined" ? null : new Path2D(d);
  const fill = (d: string, color: Paint = ink) => { const s = trace(d); if (s) { ctx.fillStyle = color; ctx.fill(s); } };
  const pen = (d: string, color: Paint = ink, width = 2) => { const s = trace(d); if (s) { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(s); } };
  const clip = (d: string) => { const s = trace(d); if (s) ctx.clip(s); };
  const oval = (x: number, y: number, rx: number, ry: number, color: Paint | null, stroke?: string, width = 1) => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, tau);
    if (color) { ctx.fillStyle = color; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  };
  const slab = (x: number, y: number, w: number, h: number, r: number | number[], color: Paint | null, stroke?: string, width = 1) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    if (color) { ctx.fillStyle = color; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  };
  const ramp = (x: number, y: number, u: number, v: number, ...colors: string[]) => {
    const g = ctx.createLinearGradient(x, y, u, v);
    colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
    return g;
  };
  const at = (x: number, y: number, angle = 0, zoom = 1) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(zoom, zoom);
  };
  return { fill, pen, clip, oval, slab, ramp, at };
}

/** One evidence photograph in a 182 x 132 gate: a single object under a desk lamp. */
export function paintClue(ctx: Surface, kind: ClueKind | "papers" | null, index: number, accent: string, font: string, density: number): void {
  const { fill, pen, clip, oval, slab, ramp, at } = tools(ctx);
  const steel = () => ramp(-40, -40, 40, 40, "#6b6862", "#2a2826", "#0f0e0e");
  const pale = () => ramp(-40, -40, 30, 50, "#fffdf3", "#e2dccb", "#a9a292");
  const base = ctx.createRadialGradient(84, 52, 6, 91, 66, 122);
  base.addColorStop(0, "#f7f1de");
  base.addColorStop(.52, "#c9c1ad");
  base.addColorStop(1, "#4c4740");
  ctx.fillStyle = base;
  ctx.fillRect(-8, -8, 200, 148);
  for (let i = 0; i < 9; i++) pen("M-10 " + (i * 17 - 4) + " Q80 " + (i * 17 - 9 + i % 3 * 5) + " 194 " + (i * 17 - 2), "#5b523f2e", 1.2);
  // A bare scale strip, as used beside real evidence. It carries no wording.
  slab(0, 119, 182, 13, 0, "#fbf7ea");
  for (let i = 0; i < 26; i++) slab(i * 7.2, 119, i % 2 ? 0 : 7.2, 5.5, 0, ink);
  for (let i = 0; i < 26; i++) pen("M" + i * 7.2 + " 125 V" + (i % 5 ? 128 : 131), "#2a2826", 1);
  const cast = (blur: number, dy: number) => {
    ctx.shadowColor = blur ? "#120c07a6" : "transparent";
    ctx.shadowBlur = blur * density;
    ctx.shadowOffsetX = dy * .7 * density;
    ctx.shadowOffsetY = dy * density;
  };
  at(91, 60);
  if (kind === "footprint") {
    for (const [x, y, turn, tone] of [[-31, 6, -.3, "#3d3933"], [29, -4, -.12, ink]] as const) {
      at(x, y, turn, x > 0 ? 1.06 : .92);
      if (x < 0) ctx.scale(-1, 1);
      const sole = "M-3 -53 C12 -55 20 -40 19 -23 C18 -9 12 -2 12 10 C-1 14 -9 12 -14 9 C-13 -3 -21 -15 -20 -31 C-19 -45 -13 -52 -3 -53Z";
      const heel = "M-13 18 C-5 22 6 22 13 18 C16 31 15 48 1 50 C-14 50 -17 34 -13 18Z";
      fill(sole, tone);
      fill(heel, tone);
      ctx.save();
      clip(sole + heel);
      for (let i = 0; i < 16; i++) pen("M-26 " + (-54 + i * 7) + " L0 " + (-47 + i * 7) + " L26 " + (-54 + i * 7), "#d8d0bcd9", 2.3);
      ctx.restore();
      pen(sole, tone, 3.4);
      pen(heel, tone, 3.4);
      ctx.restore();
    }
    for (let i = 0; i < 26; i++) oval(-80 + i * 47 % 160, -50 + i * 31 % 104, .8 + i % 3 * .7, .8, "#3a342b80");
  } else if (kind === "fingerprint") {
    slab(-43, -52, 86, 104, 8, pale());
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, 0, 31, 42, .06, 0, tau);
    ctx.clip();
    for (let r = 2; r < 60; r += 5.2) pen("M" + -r * .82 + " 50 C" + -r * 1.1 + " " + (12 - r) + " " + -r * .7 + " " + (6 - r * 1.05) + " 1 " + (5 - r) + " C" + r * .8 + " " + (6 - r) + " " + r * 1.1 + " " + (16 - r * .7) + " " + r * .9 + " 50", ink, 2.5);
    ctx.restore();
  } else if (kind === "key" || kind === "padlock") {
    if (kind === "padlock") {
      cast(7, 5);
      pen("M-20 -8 V-24 C-20 -51 20 -51 20 -24 V-8", steel(), 10);
      slab(-34, -10, 68, 58, 9, steel());
      cast(0, 0);
      pen("M-15 -9 V-24 C-14 -43 8 -46 14 -32", "#f3eddc8c", 2.4);
      oval(0, 13, 7, 7, "#efe8d6");
      fill("M-4 16 H4 L7 33 H-7Z", "#efe8d6");
      pen("M-27 -3 H25", "#ffffff59", 2.6);
    } else {
      at(-4, 0, -.42, 1.12);
      cast(7, 6);
      ctx.beginPath();
      ctx.arc(-36, 0, 23, 0, tau);
      ctx.moveTo(-26, 0);
      ctx.arc(-39, 0, 11, 0, tau, true);
      ctx.fillStyle = steel();
      ctx.fill("evenodd");
      fill("M-15 -6 H62 L68 0 L62 6 H56 V20 H48 V11 H42 V24 H33 V6 H-15Z", steel());
      cast(0, 0);
      pen("M-54 -9 C-49 -21 -32 -24 -22 -15 M-14 -3 H60", "#fffbee9e", 2.3);
      slab(-17, -8, 6, 16, 2, "#100f0f");
      ctx.restore();
    }
  } else if (kind === "photo") {
    for (const turn of [.17, -.09]) {
      at(turn > 0 ? 10 : -5, turn > 0 ? 3 : -2, turn, 1.02);
      cast(8, 5);
      slab(-52, -42, 104, 82, 1.5, turn > 0 ? "#ded6c2" : "#fffdf4");
      cast(0, 0);
      if (turn < 0) {
        ctx.beginPath();
        ctx.rect(-46, -36, 92, 63);
        ctx.clip();
        slab(-46, -36, 92, 63, 0, ramp(0, -36, 0, 30, "#8f897b", "#e9e2d0", "#a59d8b"));
        oval(24, -17, 11, 11, "#fffdf0");
        fill("M-46 6 L-22 -13 L-3 2 L18 -11 L46 7 V28 H-46Z", "#6b655a");
        for (const [x, s] of [[-13, 1], [9, .86]]) {
          at(x, 6, 0, s);
          oval(0, -12, 7.6, 8.4, ink);
          fill("M-14 24 C-14 4 -9 -2 0 -2 C9 -2 14 4 14 24Z", ink);
          ctx.restore();
        }
        ctx.restore();
        continue;
      }
      ctx.restore();
    }
  } else if (kind === "phone" || kind === "call") {
    at(0, 0, .16);
    cast(9, 6);
    slab(-29, -54, 58, 108, 9, ink);
    cast(0, 0);
    slab(-25, -46, 50, 90, 4, ramp(-25, -46, 25, 44, "#ece5d2", "#8f887a", "#474239"));
    slab(-19, -35, 38, 14, 4, "#fffdf4");
    slab(-14, -30, 22, 3.4, 2, ink);
    if (kind === "phone") pen("M25 -20 L6 -8 L12 4 L-8 14 L-3 30 L-14 44 M6 -8 L-16 -14 M12 4 L25 9 M-8 14 L-25 11", "#1d1b1acc", 1.5);
    oval(0, 49, 2.6, 2.6, "#6a655c");
    ctx.restore();
  } else if (kind === "letter") {
    at(3, 3, -.12);
    cast(8, 5);
    slab(-57, -27, 114, 72, 3, "#d9d0ba");
    cast(4, 2);
    slab(-45, -52, 90, 68, 1, "#fffef6");
    cast(0, 0);
    for (let i = 0; i < 6; i++) pen("M-35 " + (-39 + i * 9) + " q6 -5 11 0 t11 0 t11 0 t11 0" + (i % 3 === 2 ? "" : " t11 0 t11 0"), "#262320", 1.9);
    fill("M-57 -14 L0 24 L57 -14 V45 H-57Z", "#efe7d2");
    pen("M-57 45 L-14 13 M57 45 L14 13 M-57 -14 L0 24 L57 -14", "#6f6654", 1.8);
    oval(0, 24, 9, 9, accent);
    oval(-2, 22, 5, 5, null, "#ffffff70", 1.4);
    ctx.restore();
  } else if (kind === "map") {
    at(0, 0, -.06);
    cast(8, 5);
    for (let i = 0; i < 4; i++) fill("M" + (-68 + i * 34) + " " + (i % 2 ? -36 : -45) + " L" + (-34 + i * 34) + " " + (i % 2 ? -45 : -36) + " V" + (i % 2 ? 37 : 46) + " L" + (-68 + i * 34) + " " + (i % 2 ? 46 : 37) + "Z", i % 2 ? "#cfc6b0" : "#f8f2e0");
    cast(0, 0);
    pen("M-64 14 C-38 -2 -28 30 0 13 S42 5 65 21 M-60 -20 C-34 -35 -22 -7 6 -21 S50 -29 64 -14 M-20 -40 C-26 -8 -12 10 -21 41 M26 -41 C19 -12 34 14 24 40", "#6d6655", 1.9);
    ctx.setLineDash([6, 5]);
    pen("M-49 28 C-36 5 -14 21 0 0 S27 -14 41 -14", ink, 3);
    ctx.setLineDash([]);
    oval(-49, 28, 4.6, 4.6, ink);
    pen("M33 -22 L49 -6 M49 -22 L33 -6", accent, 5);
    ctx.restore();
  } else if (kind === "receipt" || kind === "ticket") {
    if (kind === "receipt") {
      at(0, 0, .09);
      cast(8, 5);
      fill("M-31 -54 L31 -54 L31 48 L25 54 L19 48 L12 54 L6 48 L0 54 L-6 48 L-12 54 L-19 48 L-25 54 L-31 48Z", "#fffef7");
      cast(0, 0);
      pen("M-17 -44 H17", ink, 5);
      for (let i = 0; i < 6; i++) pen("M-23 " + (-28 + i * 9) + " H" + (2 - i % 3 * 5) + " M13 " + (-28 + i * 9) + " H23", "#4c473f", 2.4);
      pen("M-23 28 H23", ink, 1.4);
      pen("M-23 38 H-6 M5 38 H23", ink, 5);
    } else {
      at(0, 0, -.18);
      cast(8, 5);
      fill("M-60 -29 H60 V-9 A9 9 0 0 0 60 9 V29 H-60 V9 A9 9 0 0 0 -60 -9Z", pale());
      cast(0, 0);
      ctx.setLineDash([4, 4]);
      pen("M26 -28 V28", "#3a362e", 2);
      ctx.setLineDash([]);
      pen("M-46 -14 H8", ink, 7);
      pen("M-46 2 H-6 M-46 13 H12", "#5a5447", 3);
      for (let i = 0; i < 8; i++) pen("M" + (34 + i * 2.8) + " -18 V18", ink, i % 3 ? 1 : 2);
    }
    ctx.restore();
  } else if (kind === "book") {
    at(0, 0, -.13);
    cast(9, 6);
    slab(-41, -51, 86, 104, 4, "#e9e2cf");
    slab(-45, -54, 84, 104, 5, steel());
    cast(0, 0);
    slab(-45, -54, 14, 104, [5, 0, 0, 5], "#0b0a0a");
    slab(-18, -34, 44, 25, 2, "#efe8d5");
    pen("M-10 -25 H18 M-10 -18 H9", "#3b372f", 2.4);
    pen("M24 -54 V50", "#8d8677", 4);
    fill("M-3 50 H7 V67 L2 61 L-3 67Z", accent);
    ctx.restore();
  } else if (kind === "watch") {
    at(0, 0, -.24);
    cast(8, 5);
    slab(-14, -58, 28, 116, 6, steel());
    oval(0, 0, 35, 35, steel());
    cast(0, 0);
    oval(0, 0, 29, 29, "#fffdf2");
    for (let i = 0; i < 12; i++) { at(0, 0, i * tau / 12); slab(-1.2, -26, i % 3 ? 1.8 : 3.4, i % 3 ? 4 : 7, 0, ink); ctx.restore(); }
    pen("M0 0 L-11 -10", ink, 4.5);
    pen("M0 0 L13 -17", ink, 3);
    pen("M0 5 L-4 20", accent, 1.8);
    oval(0, 0, 3.4, 3.4, ink);
    slab(35, -4, 6, 8, 2, "#2a2826");
    ctx.restore();
  } else if (kind === "wallet" || kind === "bag") {
    if (kind === "wallet") {
      at(0, 4, -.07);
      cast(8, 5);
      for (const [dy, dx] of [[-17, 7], [-9, 0]]) { slab(-47 + dx, -36 + dy, 92, 50, 2, "#ece5d1", "#5a5446", 1.2); oval(dx, -20 + dy, 10, 12, "#a89f8a"); }
      slab(-57, -26, 114, 70, 8, steel());
      cast(0, 0);
      pen("M-51 -20 H51 V38 H-51Z", "#b9b1a07a", 1.3);
      slab(20, -4, 40, 25, [12, 3, 3, 12], "#35322e", "#a69e8d", 1.2);
      oval(33, 8, 5, 5, "#efe8d6");
    } else {
      pen("M-22 -20 C-22 -59 22 -59 22 -20", ink, 6);
      cast(8, 5);
      fill("M-42 -24 H42 C48 -5 54 23 55 40 Q55 48 46 48 H-46 Q-55 48 -55 40 C-54 23 -48 -5 -42 -24Z", steel());
      cast(0, 0);
      fill("M-43 -24 H43 L36 6 Q35 11 29 11 H-29 Q-35 11 -36 6Z", "#4c4843");
      pen("M-37 -20 L-31 5 H31 L37 -20", "#d8d0bc75", 1.4);
      slab(-8, 3, 16, 15, 3, "#efe7d3");
      oval(0, 10, 2.6, 2.6, ink);
    }
    if (kind === "wallet") ctx.restore();
  } else if (kind === "email") {
    cast(8, 5);
    slab(-60, -50, 120, 78, 7, ink);
    cast(0, 0);
    slab(-54, -44, 108, 66, 3, ramp(-54, -44, 54, 22, "#f6f0df", "#a49c8b"));
    fill("M-74 32 H74 L66 43 H-66Z", "#3b3732");
    slab(-34, -32, 68, 44, 3, "#fffef8", ink, 2.4);
    pen("M-34 -30 L0 -6 L34 -30 M-34 11 L-10 -11 M34 11 L10 -11", ink, 2.4);
    oval(35, -32, 11, 11, accent);
    pen("M35 -38 V-31", "#fffdf4", 3.4);
    oval(35, -26.4, 1.9, 1.9, "#fffdf4");
  } else if (kind === "cctv") {
    slab(-72, -46, 14, 74, 3, ramp(-72, 0, -58, 0, "#8d8678", "#3a3731"));
    pen("M-60 14 H-30 L-14 -4", "#2b2926", 11);
    pen("M-60 12 H-30 L-14 -6", "#77716480", 3);
    at(8, -10, .24);
    cast(9, 6);
    slab(-46, -24, 100, 44, 9, ramp(0, -24, 0, 22, "#fbf5e5", "#a8a08f", "#5d574c"));
    cast(0, 0);
    fill("M-52 -31 H66 Q70 -31 70 -26 V-20 H-52Z", "#262421");
    slab(48, -18, 17, 34, 7, "#121110");
    oval(57, -1, 7, 13, "#4a463f");
    oval(57, -1, 4, 8, "#080808");
    oval(55.6, -5, 1.8, 2.8, "#fffbef");
    oval(34, 9, 3.6, 3.6, accent);
    ctx.restore();
    fill("M66 6 L98 30 V84 L52 24Z", "#fff7da30");
  } else if (kind === "camera") {
    cast(8, 5);
    slab(-52, -29, 104, 72, 9, steel());
    fill("M-24 -28 L-16 -44 H16 L24 -28Z", "#2b2927");
    slab(-44, -36, 18, 9, 3, "#1b1a19");
    cast(0, 0);
    slab(-52, -15, 104, 40, 0, "#171616");
    oval(0, 7, 31, 31, "#8b8475");
    oval(0, 7, 27, 27, "#0d0c0c");
    oval(0, 7, 18, 18, "#3a3732");
    oval(0, 7, 10, 10, "#080808");
    oval(-8, -1, 6, 4, "#fffbef");
    oval(7, 14, 2.6, 2.6, "#fffbefb0");
    slab(30, -24, 14, 7, 2, "#efe8d5");
  } else if (kind === "glasses" || kind === "magnifier") {
    if (kind === "magnifier") {
      at(-6, -4, 0);
      cast(8, 6);
      pen("M22 22 L52 50", ink, 13);
      oval(0, 0, 34, 34, "#ffffff52", ink, 8);
      cast(0, 0);
      pen("M-22 -8 C-18 -22 -4 -27 8 -23", "#ffffffd9", 4);
      ctx.restore();
    } else {
      at(0, 3, -.08);
      cast(6, 6);
      for (const s of [-1, 1]) slab(s < 0 ? -58 : 10, -22, 48, 38, 15, "#1c1a19b8", ink, 6);
      pen("M-11 -8 Q0 -17 11 -8 M-57 -12 L-68 -26 M57 -12 L68 -26", ink, 6);
      cast(0, 0);
      pen("M-48 -4 L-34 -16 M20 -4 L34 -16", "#ffffffb8", 4);
      ctx.restore();
    }
  } else if (kind === "ring") {
    cast(7, 6);
    oval(0, 15, 31, 31, null, "#262422", 11);
    cast(0, 0);
    oval(0, 15, 34, 34, null, "#fff9e6a6", 1.8);
    fill("M-19 -28 L-9 -42 H9 L19 -28 L0 -5Z", pale());
    pen("M-19 -28 H19 M-9 -42 L-6 -28 L0 -5 L6 -28 L9 -42 M-19 -28 L-9 -42 H9 L19 -28 L0 -5Z", ink, 2.2);
    pen("M-31 -44 L-25 -38 M31 -44 L25 -38 M0 -58 V-50", ink, 2.4);
  } else if (kind === "cup") {
    cast(8, 6);
    pen("M29 -16 C58 -20 58 22 25 20", ink, 8);
    fill("M-36 -30 H35 L28 36 Q27 45 17 45 H-18 Q-28 45 -29 36Z", ramp(-36, 0, 36, 0, "#fffdf3", "#d9d1bd", "#8d8676"));
    cast(0, 0);
    oval(-.5, -30, 35.5, 9, "#fffef8", ink, 2);
    oval(-.5, -28, 29, 6, "#35302a");
    pen("M-14 -47 q-6 -7 0 -13 M5 -47 q-6 -7 0 -13", "#5c5547", 3);
  } else if (kind === "shoe") {
    cast(8, 6);
    fill("M-54 -26 C-41 -19 -29 -20 -20 -30 C-8 -10 14 4 43 8 Q60 12 58 28 H-54Z", steel());
    fill("M-56 27 H60 Q61 39 52 40 H-50 Q-57 40 -56 27Z", "#f2ebd8");
    cast(0, 0);
    for (let i = 0; i < 4; i++) pen("M" + (-15 + i * 10) + " " + (-21 + i * 8) + " l-11 8", "#f6f0de", 3);
    pen("M-51 14 C-20 9 -14 20 -4 27", "#d2cab680", 2);
  } else if (kind === "hat") {
    cast(9, 6);
    oval(0, 24, 66, 15, "#1f1d1c");
    fill("M-37 24 C-38 -4 -31 -37 -17 -37 C-8 -37 -5 -29 2 -29 C10 -29 12 -38 21 -36 C33 -33 37 -2 37 24 Q0 36 -37 24Z", steel());
    cast(0, 0);
    fill("M-37 11 Q0 24 37 11 V24 Q0 36 -37 24Z", "#cfc7b4");
    pen("M-28 -16 C-25 -30 -20 -32 -14 -31", "#ffffff70", 2.4);
  } else if (kind === "umbrella") {
    at(0, 0, .5);
    cast(8, 6);
    pen("M0 -58 V42 Q0 56 12 55 Q21 54 21 45", ink, 5);
    fill("M0 -50 C10 -30 17 0 14 24 L0 30 L-14 24 C-17 0 -10 -30 0 -50Z", steel());
    cast(0, 0);
    pen("M0 -48 C-6 -20 -7 4 -5 27 M0 -48 C6 -20 7 4 5 27", "#d9d1bd8c", 1.6);
    slab(-15, 3, 30, 5, 2, "#e9e1cd");
    ctx.restore();
  } else if (kind === "box") {
    cast(8, 6);
    fill("M-52 -19 L0 -39 L52 -19 L0 2Z", "#e9e1cc");
    fill("M-52 -19 L0 2 V49 L-52 25Z", "#a69d89");
    fill("M52 -19 L0 2 V49 L52 25Z", "#6d675b");
    cast(0, 0);
    fill("M-31 -27 L21 -7 V8 L33 3 V-12 L-19 -32Z", "#fffdf2");
    pen("M-52 -19 L0 2 L52 -19 M0 2 V49", ink, 2.2);
  } else if (kind === "door") {
    fill("M-34 56 L-34 -58 H34 V56Z", "#0d0c0c");
    fill("M-28 54 V-52 L20 -42 V60Z", steel());
    pen("M-20 -38 L12 -32 V-2 L-20 -3Z M-20 7 L12 9 V44 L-20 40Z", "#cfc7b38a", 1.9);
    oval(14, 7, 4, 4, "#f7f0dc");
    fill("M22 -42 L34 -52 V56 L22 60Z", "#fff9e6");
    fill("M22 60 L34 56 L78 60 H22Z", "#fff9e6a6");
  } else if (kind === "car") {
    cast(9, 6);
    fill("M-66 25 V7 Q-66 -2 -55 -4 L-40 -7 L-22 -29 Q-19 -33 -12 -33 H18 Q25 -33 29 -28 L43 -7 L57 -3 Q67 0 67 10 V25Z", steel());
    cast(0, 0);
    fill("M-32 -8 L-18 -26 H0 V-8Z M6 -26 H19 L33 -8 H6Z", "#e2dbc8");
    for (const x of [-37, 38]) { oval(x, 25, 15, 15, ink); oval(x, 25, 6.5, 6.5, "#ddd5c1"); }
    oval(61, 7, 4.5, 4, "#fffdf2");
    pen("M-58 6 H54", "#ffffff4d", 1.6);
  } else if (kind === "candle") {
    cast(8, 5);
    slab(-15, -17, 30, 66, 3, ramp(-15, 0, 15, 0, "#fffdf2", "#ddd5c1", "#8e8777"));
    cast(0, 0);
    fill("M-15 -14 Q-9 -8 -8 6 Q-6 12 -3 5 Q0 -7 15 -13 V-17 H-15Z", "#fffef8");
    pen("M0 -17 V-25", ink, 2.6);
    fill("M0 -56 C12 -42 12 -27 0 -23 C-12 -27 -12 -42 0 -56Z", "#fffef4");
    pen("M0 -56 C12 -42 12 -27 0 -23 C-12 -27 -12 -42 0 -56Z", "#5b5242", 1.8);
  } else if (kind === "bottle") {
    at(0, 0, .12);
    cast(8, 6);
    fill("M-9 -56 H9 V-30 C9 -22 24 -18 24 -4 V46 Q24 54 16 54 H-16 Q-24 54 -24 46 V-4 C-24 -18 -9 -22 -9 -30Z", steel());
    cast(0, 0);
    slab(-11, -60, 22, 10, 2, "#cfc6b2");
    slab(-24, 4, 48, 29, 0, "#f3ecda");
    pen("M-14 14 H14 M-14 22 H6", "#3a362f", 2.6);
    pen("M-17 -4 C-17 -12 -5 -18 -4 -26", "#ffffff8c", 2.6);
    ctx.restore();
  } else if (kind === "flower") {
    at(0, 8, .3);
    cast(6, 5);
    pen("M0 0 C-3 20 2 34 -3 52", ink, 5);
    fill("M-1 27 C12 12 28 15 31 18 C24 34 8 35 -1 27Z M-1 38 C-15 24 -29 28 -31 32 C-22 45 -8 45 -1 38Z", "#2c2a27");
    cast(0, 0);
    for (let i = 0; i < 8; i++) { at(0, -17, i * tau / 8); oval(0, -17, 9.5, 15, i % 2 ? "#fffdf2" : "#d8d0bc", "#35312a", 1.6); ctx.restore(); }
    oval(0, -17, 10, 10, "#2a2724");
    ctx.restore();
  } else if (kind === "feather") {
    at(0, 0, .62);
    cast(7, 6);
    fill("M0 -58 C17 -44 23 -12 14 20 L8 14 L9 28 C6 34 3 37 0 40 C-3 37 -6 34 -9 27 L-16 24 L-12 14 C-22 -14 -16 -44 0 -58Z", steel());
    cast(0, 0);
    pen("M0 -50 C3 -10 1 24 -4 60", "#efe8d6", 2.6);
    for (let i = 0; i < 9; i++) pen("M" + (1.5 - i * .15) + " " + (-34 + i * 8) + " l" + (11 - i % 3) + " -9 M" + (1.5 - i * .15) + " " + (-34 + i * 8) + " l" + (i % 3 - 12) + " -8", "#d9d1bd6e", 1.3);
    ctx.restore();
  } else if (kind === "window") {
    cast(8, 5);
    slab(-46, -54, 92, 100, 2, "#fffaf0");
    cast(0, 0);
    slab(-39, -47, 78, 86, 0, ramp(-39, -47, 39, 39, "#1b1a19", "#3d3933"));
    oval(16, -26, 9, 9, "#fff8e2");
    // Both wings stand open.
    for (const s of [-1, 1]) {
      fill("M" + s * 39 + " -47 L" + s * 72 + " -58 V52 L" + s * 39 + " 39Z", pale());
      pen("M" + s * 45 + " -42 L" + s * 66 + " -49 V-4 L" + s * 45 + " -3Z M" + s * 45 + " 5 L" + s * 66 + " 5 V43 L" + s * 45 + " 34Z", "#4c473f", 2.4);
    }
    slab(-52, 42, 104, 9, 2, "#cfc7b4");
  } else if (kind === "papers") {
    // The case itself, before any clue is named: two sheets under a clip.
    for (const turn of [.13, -.06]) {
      at(turn > 0 ? 7 : -3, 2, turn);
      cast(8, 5);
      slab(-41, -54, 82, 104, 2, turn > 0 ? "#dcd4c0" : "#fffdf4");
      cast(0, 0);
      if (turn < 0) {
        slab(-31, -40, 40, 7, 1, ink);
        for (let i = 0; i < 7; i++) pen("M-31 " + (-21 + i * 9) + " H" + (30 - i * 17 % 23), "#5a5447", 2.4);
        pen("M20 -44 V-62 C20 -70 32 -70 32 -62 V-40 C32 -34 25 -34 25 -40 V-58", "#77716a", 2.6);
      }
      ctx.restore();
    }
  } else {
    // Numbered marker: says "a clue is here" without inventing what it looks like.
    cast(9, 7);
    fill("M-42 38 L-26 -42 H26 L42 38Z", "#fbd84a");
    fill("M-42 38 L42 38 L47 48 H-47Z", "#a87f13");
    cast(0, 0);
    pen("M-26 -42 H26", "#fff6cf", 3);
    ctx.font = "800 62px " + font;
    ctx.textAlign = "center";
    ctx.fillStyle = ink;
    if (index >= 0) ctx.fillText(String(index + 1), 0, 25);
  }
  ctx.restore();
  // Film grain and lamp fall-off tie every object to the same roll of film.
  for (let j = 0; j < 90; j++) {
    const x = j * 53 % 182, y = j * 97 % 132;
    pen("M" + x + " " + y + " l1 " + (3 + j * 7 % 19), "#fffbe529", .6);
  }
  const edge = ctx.createRadialGradient(91, 60, 60, 91, 66, 124);
  edge.addColorStop(0, "#1b130a00");
  edge.addColorStop(1, "#1b130a9c");
  ctx.fillStyle = edge;
  ctx.fillRect(-8, -8, 200, 148);
}

export type PressPlace = "library" | "shop" | "building";
export const pressPlace = (text: string): PressPlace => /ห้องสมุด|หนังสือ|โรงเรียน|มหาวิทยาลัย|นักอ่าน/u.test(text) ? "library"
  : /ร้าน|ตลาด|ห้าง|คาเฟ่|ช็?อป|สาขา/u.test(text) ? "shop" : "building";

/** Press picture for a story about a time of day: the place by day or night, under a clock set to that time. */
export function paintPressClock(ctx: Surface, w: number, h: number, time: SpokenClock, place: PressPlace, now: number, seconds: number): void {
  const { fill, pen, oval, slab, ramp, at } = tools(ctx);
  const night = time.hour >= 18 || time.hour < 6;
  ctx.save();
  ctx.scale(w / 436, w / 436);
  h *= 436 / w;
  const ground = h - 34;
  slab(0, 0, 436, h, 0, night ? ramp(0, 0, 90, h, "#0c0c0d", "#2b2a29", "#716b60") : ramp(0, 0, 60, h, "#8d8678", "#d9d1be", "#f7f0de"));
  if (night) {
    for (let i = 0; i < 46; i++) oval(i * 89 % 436, i * 53 % (h * .62), .8 + (i % 4) * .4 + .4 * Math.sin(now * 2 + i), .9, "#fffbe8c9");
    oval(66, 56, 29, 29, "#fff8e2");
    oval(79, 48, 26, 26, "#191919");
  } else {
    oval(70, 62, 31, 31, "#fffdf2");
    for (let i = 0; i < 12; i++) { at(70, 62, i * tau / 12 + now * .05); slab(-2, -51, 4, 12, 2, "#fffdf2"); ctx.restore(); }
  }
  for (let i = 0; i < 12; i++) {
    const x = i * 41 - 12, y = ground - 58 - i * 37 % 74;
    slab(x, y, 34, h - y, 0, night ? "#171616" : "#b4ab98");
    for (let a = 0; a < 3; a++) for (let b = 0; b < 6; b++) if ((a * 5 + b * 3 + i * 7) % 4 === 0) slab(x + 5 + a * 9, y + 9 + b * 14, 5, 7, 0, night ? "#e9dfc2b0" : "#8a8271");
  }
  const lit = night ? "#fff6d2" : "#4b463e";
  const stone = night ? ramp(0, ground - 160, 0, ground, "#59544b", "#8a8375", "#3a3732") : ramp(0, ground - 160, 0, ground, "#fffbef", "#ddd5c1", "#a39b89");
  // A tall cut brings the place nearer.
  const near = Math.min(1.26, Math.max(1, h / 330));
  at(144 * near - 6 * (near - 1), ground, 0, near);
  if (place === "library") {
    fill("M-128 0 V-104 H128 V0Z", stone);
    fill("M-142 -103 L0 -165 L142 -103 V-93 H-142Z", night ? "#7f786b" : "#efe8d5");
    pen("M-142 -103 L0 -165 L142 -103Z M-142 -93 H142", ink, 3.4);
    // Open book in the pediment names the place without a sign.
    fill("M0 -113 C-10 -121 -25 -121 -34 -117 V-137 C-24 -141 -10 -140 0 -132 C10 -140 24 -141 34 -137 V-117 C25 -121 10 -121 0 -113Z", night ? "#fff6d2" : "#fffdf5");
    pen("M0 -113 C-10 -121 -25 -121 -34 -117 V-137 C-24 -141 -10 -140 0 -132 C10 -140 24 -141 34 -137 V-117 C25 -121 10 -121 0 -113Z M0 -132 V-113", ink, 2.6);
    for (const x of [-92, -46, 46, 92]) {
      slab(x - 15, -80, 30, 62, [15, 15, 0, 0], lit, ink, 2.4);
      for (let row = 0; row < 3; row++) {
        pen("M" + (x - 14) + " " + (-58 + row * 18) + " H" + (x + 14), "#231f1a", 2.4);
        for (let b = 0; b < 6; b++) slab(x - 12 + b * 4.2, -70 + row * 18 + (b * 3 + row) % 4, 3, 11 - (b * 3 + row) % 4, 0, "#2f2a24");
      }
    }
    slab(-21, -82, 42, 82, [21, 21, 0, 0], lit, ink, 3);
    pen("M0 -80 V0", ink, 2.4);
    for (const x of [-119, -69, -24, 24, 69, 119]) { slab(x - 6, -92, 12, 90, 0, night ? "#a79f8d" : "#fffaea", ink, 2); slab(x - 9, -94, 18, 7, 0, night ? "#c5bca7" : "#fffaea", ink, 1.8); }
  } else if (place === "shop") {
    fill("M-122 0 V-140 H122 V0Z", stone);
    pen("M-122 0 V-140 H122 V0", ink, 3.4);
    for (const x of [-82, -27, 28, 83]) slab(x - 17, -129, 34, 34, 2, lit, ink, 2.2);
    slab(-108, -58, 128, 50, 2, lit, ink, 3);
    slab(38, -64, 52, 64, 2, lit, ink, 3);
    for (let i = 0; i < 7; i++) slab(-98 + i * 17, -30 - i % 3 * 7, 11, 21 + i % 3 * 7, 3, "#37322a");
    for (let i = 0; i < 9; i++) { slab(-126 + i * 28, -86, 28, 22, [0, 0, 13, 13], i % 2 ? "#fff9e8" : "#1c1a19", ink, 2); }
  } else {
    fill("M-100 0 V-174 H100 V0Z", stone);
    pen("M-100 0 V-174 H100 V0", ink, 3.4);
    for (let row = 0; row < 4; row++) for (let col = 0; col < 5; col++) slab(-84 + col * 36, -158 + row * 34, 24, 21, 1, (row * 3 + col) % 4 ? lit : "#2c2925", ink, 1.8);
    slab(-24, -34, 48, 34, 0, lit, ink, 3);
  }
  ctx.restore();
  slab(0, ground, 436, h - ground, 0, night ? "#0e0d0d" : "#837b6c");
  if (night) { ctx.globalAlpha = .4; fill("M118 " + ground + " H170 L214 " + h + " H78Z", "#fff6d2"); ctx.globalAlpha = 1; }
  pen("M0 " + ground + " H436", ink, 3);

  // The clock hangs on its own bracket, sized to be read in a phone thumbnail.
  const r = h < 267 ? h * .33 : Math.min(108, 88 + (h - 267) * .1);
  at(436 - r - 22, Math.min(h * .43, r + 34));
  pen("M" + (r + 30) + " " + -(r + 12) + " H0 V" + -r, ink, 9);
  ctx.shadowColor = "#000000a6";
  ctx.shadowBlur = 16;
  oval(0, 0, r + 11, r + 11, ink);
  ctx.shadowColor = "transparent";
  oval(0, 0, r + 6, r + 6, null, "#a9a18f", 3);
  oval(0, 0, r, r, "#fffdf2");
  for (let i = 0; i < 60; i++) { at(0, 0, i * tau / 60); slab(i % 5 ? -.8 : -2.7, -r + 5, i % 5 ? 1.6 : 5.4, i % 5 ? 5 : i % 15 ? 13 : 19, 0, ink); ctx.restore(); }
  // The hands creep up to the hour while the story leads to it, and land on it as it is said.
  const settle = 1 - (1 - Math.min(1, Math.max(0, (seconds + .15) / .8))) ** 3;
  const wait = now - seconds;
  const creep = wait > .5 ? Math.min(1, Math.max(0, now / wait)) : settle;
  const minutes = time.hour % 12 * 60 + time.minute - 12 * (1 - settle) - 33 * (1 - creep);
  at(0, 0, minutes / 720 * tau);
  slab(-5, -r * .54, 10, r * .54 + 12, 5, ink);
  ctx.restore();
  at(0, 0, minutes / 60 * tau);
  slab(-3.4, -r * .8, 6.8, r * .8 + 14, 3.4, ink);
  ctx.restore();
  oval(0, 0, 9, 9, ink);
  oval(0, 0, 3.4, 3.4, "#fffdf2");
  ctx.restore();

  // Press screen over the whole cut.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 436, h);
  ctx.clip();
  ctx.translate(218, h / 2);
  ctx.rotate(.28);
  for (let i = -330; i < 330; i += 3.8) pen("M" + i + " -330 V330", "#1916113b", 1.3);
  ctx.restore();
  ctx.restore();
}

/** Watching eyes are a claim about somebody: only for being watched, anger and suspicion. */
const EYES = /จับตา|จ้องมอง|เฝ้า(?:มอง|ดู|จับ)|แอบ(?:มอง|ดู|ถ่าย|ฟัง|ตาม)|สะกดรอย|สอดแนม|จับผิด|ผู้ต้องสงสัย|น่าสงสัย|พิรุธ|ระแวง|ไม่ไว้(?:ใจ|วางใจ)|โกรธ|โมโห|เดือดดาล|แค้น|เกรี้ยวกราด/u;
const PRESS = [
  ["eyes", EYES],
  ["train", /รถไฟ(?!เหาะ)|บีทีเอส|(?<![A-Za-z])(?:BTS|MRT)(?![A-Za-z])/u],
  ["eggs", /ไข่(?:ไก่|เป็ด|แผง|ฟอง|เบอร์)|(?:แผง|ฟอง|โหล)ไข่/u],
  ["coins", /[\d๐-๙]\s*(?:บาท|สตางค์)|ราคา/u],
] as const;
export type PressPicture = typeof PRESS[number][0] | "papers";
/** What a press cut may show for these words. Papers are always true of a news story. */
export function pressPicture(text: string): PressPicture {
  const copy = pictureWords(text);
  return PRESS.find(([, words]) => words.test(copy))?.[0] ?? "papers";
}

/** A press cut of a thing, set to fill any crop from a strip to a half page. */
export function paintPressPicture(ctx: Surface, w: number, h: number, kind: Exclude<PressPicture, "eyes">, now: number): void {
  const { fill, pen, oval, slab, ramp, at } = tools(ctx);
  const most = { train: 1.42, eggs: 1.3, coins: 1.26, papers: 1.12 }[kind];
  const cx = w / 2, zoom = Math.min(most, Math.max(.3, h / 226)) * (1.03 - .03 * Math.min(1, now / 4));
  const ground = h / 2 + 72 * zoom;
  slab(0, 0, w, h, 0, ramp(0, 0, w * .3, h, "#8d8678", "#d9d1be", "#f3ecd9"));
  if (kind === "train") {
    for (let i = 0; i < 13; i++) {
      const x = i * 41 - 30 - now * 1.5, tall = (46 + i * 37 % 78) * zoom;
      slab(x, ground - tall - 20 * zoom, 34, h, 0, "#b4ab98");
      for (let a = 0; a < 3; a++) for (let b = 0; b < 5; b++) if ((a * 5 + b * 3 + i * 7) % 4 === 0) slab(x + 5 + a * 9, ground - tall - 11 * zoom + b * 14, 5, 7, 0, "#8a8271");
    }
  } else {
    slab(0, ground - 26 * zoom, w, h, 0, ramp(0, ground - 26 * zoom, 0, h, "#6f685b", "#3c3831"));
    pen("M0 " + (ground - 26 * zoom) + " H" + w, "#2a2722", 2);
  }
  at(cx - (kind === "train" ? 150 * Math.max(0, zoom - 1) : 0), h / 2, 0, zoom);
  if (kind === "train") {
    const shift = -14 + 22 * (1 - Math.exp(-now * .7));
    slab(-420, 62, 840, 20, 0, ramp(0, 62, 0, 82, "#efe7d4", "#8b8373"), ink, 2.6);
    for (const x of [-250, -84, 82, 248]) slab(x, 82, 34, 190, 0, ramp(x, 0, x + 34, 0, "#cfc7b4", "#7d7567"), ink, 2.4);
    slab(-420, 55, 840, 7, 0, "#37332c");
    at(shift, 0);
    const body = "M-440 48 V-52 Q-440 -60 -430 -60 H86 C132 -60 164 -24 178 20 Q184 48 162 48Z";
    fill(body, ramp(0, -60, 0, 48, "#fffdf3", "#e8e0cd", "#a59d8b"));
    fill("M-440 22 H179 Q183 48 162 48 H-440Z", "#24211d");
    fill("M100 -43 C130 -36 150 -10 158 12 H108 Q98 12 98 2 V-42Z", "#1b1a19");
    fill("M108 -36 L124 -30 112 6 H104Z", "#8b8576");
    for (const x of [-404, -292, -180, -68]) {
      slab(x, -38, 78, 40, 6, "#1f1d1b");
      fill("M" + (x + 10) + " -36 h16 l-14 36 h-10z M" + (x + 40) + " -36 h8 l-14 36 h-8z", "#8b8576");
    }
    for (const x of [-318, -206, -94, 18]) {
      slab(x, -42, 22, 86, 3, "#cfc6b3", ink, 2);
      slab(x + 4, -34, 14, 34, 3, "#1f1d1b");
    }
    slab(50, -38, 34, 40, 6, "#1f1d1b");
    pen(body, ink, 3.6);
    pen("M-440 14 H176", ink, 2.4);
    oval(164, 30, 8, 5, "#fffbe8", ink, 1.6);
    for (const x of [-380, -330, -230, -180, -40, 10, 90, 132]) oval(x, 52, 10, 8, "#141313");
    ctx.restore();
  } else if (kind === "eggs") {
    const shell = (x: number, y: number, r: number, turn: number) => {
      at(x, y, turn);
      const g = ctx.createRadialGradient(-r * .3, -r * .5, r * .1, 0, 0, r * 1.35);
      g.addColorStop(0, "#fffdf5");
      g.addColorStop(.5, "#d8cfbb");
      g.addColorStop(1, "#6a6356");
      fill("M0 " + -r * 1.28 + " C" + r * .66 + " " + -r * 1.28 + " " + r + " " + -r * .3 + " " + r + " " + r * .22 + " C" + r + " " + r * .8 + " " + r * .56 + " " + r + " 0 " + r + " C" + -r * .56 + " " + r + " " + -r + " " + r * .8 + " " + -r + " " + r * .22 + " C" + -r + " " + -r * .3 + " " + -r * .66 + " " + -r * 1.28 + " 0 " + -r * 1.28 + "Z", g);
      pen("M0 " + -r * 1.28 + " C" + r * .66 + " " + -r * 1.28 + " " + r + " " + -r * .3 + " " + r + " " + r * .22 + " M0 " + -r * 1.28 + " C" + -r * .66 + " " + -r * 1.28 + " " + -r + " " + -r * .3 + " " + -r + " " + r * .22, ink, 2.6);
      ctx.restore();
    };
    fill("M-128 -40 H128 L180 66 H-180Z", "#4b463d");
    for (let row = 0; row < 3; row++) {
      const r = 21 + row * 4.4, y = -44 + row * 38, gap = r * 2.12;
      for (let i = 0; i < 6; i++) shell((i - 2.5) * gap, y, r, (i * 7 + row * 5) % 5 * .05 - .1);
      const half = gap * 3 + 5, lip = y + r * .5;
      let wall = "M" + -half + " " + lip;
      for (let i = 0; i < 6; i++) wall += " q" + gap / 2 + " " + r * .62 + " " + gap * (i === 5 ? 1 + 10 / gap : 1) + " 0";
      fill(wall + " L" + (half + 4) + " " + (lip + r * .95) + " H" + (-half - 4) + "Z", ramp(0, lip, 0, lip + r, "#c3baa6", "#7e7667"));
      pen(wall, ink, 2.4);
    }
    pen("M-178 " + 66 + " H178", ink, 3);
  } else if (kind === "coins") {
    const stack = (x: number, y: number, count: number, r: number) => {
      oval(x + 10, y + 6, r * 1.15, r * .32, "#1a171480");
      for (let i = 0; i < count; i++) {
        const cy = y - i * 13, dx = x + (i * 5 % 3 - 1) * 2;
        slab(dx - r, cy - 11, r * 2, 12, 5, ramp(dx - r, 0, dx + r, 0, "#5a5347", "#fffaea", "#8c8473"), ink, 2);
        for (let j = 1; j < 14; j++) pen("M" + (dx - r + j * r / 7) + " " + (cy - 9) + " v8", "#2a262180", 1.3);
        oval(dx, cy - 12, r, r * .28, i === count - 1 ? "#f7f0dd" : "#b9b09d", ink, 2.2);
      }
      oval(x + ((count - 1) * 5 % 3 - 1) * 2, y - (count - 1) * 13 - 12, r * .76, r * .2, null, "#7c7566", 1.8);
    };
    stack(-108, 66, 4, 44);
    stack(-6, 70, 8, 46);
    at(108, 22, .1 + .03 * Math.sin(now * .8));
    oval(8, 4, 55, 58, "#4b463d", ink, 3);
    oval(0, 0, 55, 58, ramp(-50, -50, 50, 50, "#fffdf3", "#d5ccb8", "#8b8372"), ink, 3.2);
    oval(0, 0, 45, 48, null, "#5d564a", 2.4);
    for (let j = 0; j < 40; j++) { ctx.rotate(tau / 40); slab(-.8, -56, 1.6, 6, 0, "#3a352e"); }
    pen("M-13 -26 V26 M-13 -26 H4 C20 -26 20 -2 4 -2 H-13 M4 -2 C24 -2 24 26 4 26 H-13 M-2 -36 V36", ink, 6.5);
    ctx.restore();
    oval(-52, 88, 34, 10, "#efe7d4", ink, 2.4);
    oval(-52, 86, 25, 6.5, null, "#7c7566", 1.6);
  } else {
    // A tied bundle of the day's papers. Bars stand for type, so it says nothing of its own.
    fill("M-176 78 H190 L168 90 H-150Z", "#1a171470");
    for (let i = 0; i < 7; i++) {
      const y = 66 - i * 11, x = (i * 7 % 5 - 2) * 3;
      slab(-166 + x, y, 332, 12, [6, 2, 2, 6], ramp(0, y, 0, y + 12, "#fffaea", "#b9b09d"), ink, 2);
      pen("M" + (-150 + x) + " " + (y + 6) + " H" + (160 + x), "#6e675980", 1.3);
    }
    fill("M-124 -78 H124 L168 2 H-168Z", ramp(0, -78, 0, 2, "#e6decb", "#fffdf4"));
    const flat = (u: number, v: number) => (u * (124 + 44 * v)).toFixed(1) + " " + (-78 + 80 * v).toFixed(1);
    const bar = (u: number, v: number, u2: number, v2: number, color: string) => fill("M" + flat(u, v) + " L" + flat(u2, v) + " " + flat(u2, v2) + " " + flat(u, v2) + "Z", color);
    bar(-.72, .09, .72, .25, ink);
    pen("M" + flat(-.9, .32) + " L" + flat(.9, .32), ink, 2);
    bar(-.9, .4, -.04, .93, "#8a8271");
    fill("M" + flat(-.9, .93) + " L" + flat(-.66, .58) + " " + flat(-.44, .8) + " " + flat(-.26, .62) + " " + flat(-.04, .93) + "Z", "#4b463d");
    for (let i = 0; i < 6; i++) for (const [a, b] of [[.05, .45], [.52, .9]]) bar(a, .41 + i * .093, i === 5 ? (a + b) / 2 : b, .44 + i * .093, "#6e6759");
    pen("M-124 -78 H124 L168 2 H-168Z", ink, 3.2);
    pen("M18 -78 L24 2 V76 M-146 -36 L146 -36 M146 -36 L166 20 V74", "#fffaf0", 6);
    pen("M18 -78 L24 2 V76 M-146 -36 L146 -36", "#5a5244", 2.6);
    pen("M21 -36 C-4 -66 -30 -46 21 -36 C46 -66 70 -46 21 -36 L4 -14 M21 -36 L42 -14", ink, 4.4);
  }
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  ctx.translate(cx, h / 2);
  ctx.rotate(.28);
  for (let i = -330; i < 330; i += 3.8) pen("M" + i + " -330 V330", "#1916113b", 1.3);
  ctx.restore();
}
