import { pictureWords } from "./picture-words";
import { doodleProp, type DoodleProp } from "./study-doodle";

type Ctx = CanvasRenderingContext2D;
export type BoardStepArt = "light" | "sound" | "record";

const INK = "#0b1a33";
const RULES: Record<BoardStepArt, RegExp> = {
  light: /(?<!รถ|เติม|หมด|ตั้ง|กระทะ|เตา|ใช้|กอง|ก่อ|ลูก|ดอกไม้|พลุ|เร่ง|เบา|ลด|ด้วย)ไฟ(?!ล์|ลท์|แนน|ไหม้|เขียว|แดง|ท์|นอล|แรง|กลาง|อ่อน|ลุก|ป่า|แช็[กค]|ลวก)|ใช้ไฟ(?=อย่างน้อย|\s*\d|ดวง|วง|สตูดิโอ|ส่อง)|แสง(?!โสม|แดด|อาทิตย์|จันทร์|ดาว)|โคม(?!ลอย)|หลอดไฟ/u,
  record: /กด(?:อัด|ถ่าย|บันทึก)|อัด(?=คลิป|วิดีโอ|วีดีโอ|หน้าจอ|เลย|ใหม่|\s|$)|เริ่มถ่าย|บันทึก(?:วิดีโอ|วีดีโอ|ภาพ|คลิป|หน้าจอ)/u,
  sound: /เสียง(?!ดัง|ข้าง)|หูฟัง|เพลง|ดนตรี|ลำโพง/u,
};
const AWAY = /ไม่|อย่า(?!ง)|ห้าม|เลิก|หยุด|(?<!เ)ปิด|ไร้/u;

/** The thing a step on the board is about, or null when it names none that can be drawn. */
export function boardStepArt(copy: string): BoardStepArt | DoodleProp | null {
  const text = pictureWords(copy);
  const away = text.search(AWAY);
  let found: BoardStepArt | null = null, first = Infinity;
  for (const kind of Object.keys(RULES) as BoardStepArt[]) {
    const at = text.search(RULES[kind]);
    if (at >= 0 && at < first) { found = kind; first = at; }
  }
  if (away >= 0 && away < first) return null;
  const other = doodleProp(text);
  // "อัดเสียง" is about the microphone, "เช็กเสียง" about the sound.
  if (other === "mic" && first > 0 || !found) return other;
  return found;
}

/** Draws the object around the origin, about 120 wide. `on` 0..1 switches it on. */
export function paintBoardStep(c: Ctx, kind: BoardStepArt, seconds: number, on: number, lime: string) {
  const line = (color: string, width: number, ...xy: number[]) => {
    c.beginPath();
    c.moveTo(xy[0], xy[1]);
    for (let i = 2; i < xy.length; i += 2) c.lineTo(xy[i], xy[i + 1]);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  };
  const disc = (x: number, y: number, r: number, fill: string | CanvasGradient, stroke?: string, width = 5) => {
    c.beginPath();
    c.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
    c.fillStyle = fill;
    c.fill();
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
  };
  const box = (x: number, y: number, w: number, h: number, r: number, fill: string | CanvasGradient, stroke?: string, width = 5) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fillStyle = fill;
    c.fill();
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
  };
  const gradient = (y: number, y2: number, ...colors: string[]) => {
    const g = c.createLinearGradient(0, y, 0, y2);
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
    return g;
  };
  c.save();
  c.lineCap = "round";
  c.lineJoin = "round";
  if (kind === "light") {
    if (on > 0) {
      const g = c.createRadialGradient(0, -10, 8, 0, -10, 78);
      g.addColorStop(0, "#fff3a0");
      g.addColorStop(1, "#ffd32600");
      c.save();
      c.globalAlpha *= on;
      c.fillStyle = g;
      c.fillRect(-80, -90, 160, 160);
      for (let i = 0; i < 9; i++) {
        const a = Math.PI * (0.86 + i * 0.16), from = 50, to = from + (13 + 4 * Math.sin(seconds * 6 + i * 2)) * on;
        line(INK, 10, Math.cos(a) * from, -10 + Math.sin(a) * from, Math.cos(a) * to, -10 + Math.sin(a) * to);
        line("#ffd326", 5, Math.cos(a) * from, -10 + Math.sin(a) * from, Math.cos(a) * to, -10 + Math.sin(a) * to);
      }
      c.restore();
    }
    c.beginPath();
    c.arc(0, -12, 37, Math.PI * 0.72, Math.PI * 2.28);
    c.quadraticCurveTo(17, 28, 16, 36);
    c.lineTo(-16, 36);
    c.quadraticCurveTo(-17, 28, -24, 17);
    c.closePath();
    c.fillStyle = "#e4f1f7";
    c.fill();
    c.save();
    c.globalAlpha *= on;
    c.fillStyle = gradient(-48, 34, "#fff7b8", "#ffd326");
    c.fill();
    c.restore();
    c.strokeStyle = INK;
    c.lineWidth = 5.5;
    c.stroke();
    line(on > 0.5 ? "#e0701a" : "#7d93a8", 4, -8, 34, -12, 2, -4, 9, 4, 1, 10, 9, 8, 34);
    line("#ffffff", 6, -22, -18, -15, -30);
    box(-17, 36, 34, 25, 7, gradient(36, 61, "#c7d6e4", "#7f93ab"), INK);
    line(INK, 3.5, -16, 45, 16, 43);
    line(INK, 3.5, -16, 53, 16, 51);
  } else if (kind === "sound") {
    for (let i = -2; i <= 2; i++) {
      const wave = 0.5 + 0.5 * Math.sin(seconds * (7 + (i + 2) % 3) + i * 1.9), h = 12 + (18 + 38 * wave * (1 - Math.abs(i) * 0.16)) * (0.2 + 0.8 * on);
      box(i * 14 - 5, 10 - h / 2, 10, h, 5, on > 0.4 ? gradient(-22, 42, "#ff8a3d", "#f43f5e") : "#7d93a8", INK, 3.5);
    }
    c.beginPath();
    c.arc(0, 4, 54, Math.PI * 1.02, Math.PI * 1.98);
    c.strokeStyle = INK;
    c.lineWidth = 19;
    c.stroke();
    c.beginPath();
    c.arc(0, 4, 54, Math.PI * 1.02, Math.PI * 1.98);
    c.strokeStyle = "#eef6fb";
    c.lineWidth = 9;
    c.stroke();
    for (const side of [-1, 1]) {
      c.save();
      c.scale(side, 1);
      box(41, -8, 25, 52, 12, gradient(-8, 44, "#5d7391", "#27364f"), INK, 5.5);
      box(36, -2, 12, 40, 6, lime, INK, 4.5);
      c.restore();
    }
  } else {
    const press = Math.sin(Math.PI * Math.min(1, on * 1.4)) * (1 - on), beat = 0.5 + 0.5 * Math.sin(seconds * 6);
    for (let i = 0; i < 4; i++) {
      const x = i % 2 ? 1 : -1, y = i > 1 ? 1 : -1;
      line(INK, 7, x * 62, y * 32, x * 62, y * 54, x * 40, y * 54);
    }
    if (on > 0) {
      c.save();
      c.globalAlpha *= on * (0.7 - 0.5 * beat);
      disc(0, 0, 44 + 14 * beat, "#ff3b4e");
      c.restore();
    }
    disc(0, 4, 43, INK);
    disc(0, 0, 43, gradient(-43, 43, "#ffffff", "#c9d8e6"), INK, 5.5);
    disc(0, 0, 30 * (1 - 0.16 * press), on > 0.4 ? gradient(-30, 30, "#ff8080", "#ff2f45", "#c4102b") : gradient(-30, 30, "#c98a93", "#96505c"), INK, 4.5);
    c.beginPath();
    c.arc(0, 0, 20, Math.PI * 1.1, Math.PI * 1.5);
    c.strokeStyle = "#ffffffb8";
    c.lineWidth = 5;
    c.stroke();
  }
  c.restore();
}
