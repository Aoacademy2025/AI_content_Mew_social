import type { MotionBrandCi } from "../lib/motion-broll-catalog";
import { motionAction, motionSubject } from "./MotionAction";
import { archiveEvent } from "./archive-art";
import { isFirstLookText } from "../lib/look";
import { spokenClock } from "../lib/thai-clock";
import { pictureWords } from "./picture-words";
import { doodleProp } from "./study-doodle";

type Direction = MotionBrandCi["direction"];

/** "น้ำใจ", "น้ำหนัก" and "ท่าทาง" are no river, so the water has to be one a boat could cross. */
const RIVER = /เรือ(?!น)|(?:แม่|ลำ|สาย|ริม|ท่า|ผืน|คุ้ง|ทาง|ข้าม)น้ำ(?!ตา|ใจ|มัน)|น้ำ(?:ท่วม|หลาก|ไหล|เชี่ยว|ขึ้น|ลง)|ลำคลอง|ริมคลอง|(?:ริม|เลียบ|ขึ้น|ข้าม)ฝั่ง|(?:เทียบ|ริม)ท่า|ทะเล(?!ทราย|าะ)|\b(?:river|boat|sea)\b/i;
/** A home of the old days. A flat for sale and the name of a village are none. */
const HOUSE = /(?<!วัด|ตำบล|อำเภอ|โรงเรียน|หมู่|ต\.|อ\.)บ้าน(?!จัดสรร|เลขที่)|หมู่บ้าน(?!จัดสรร)|(?<!โรง|ครัว)เรือน(?!จำ|หมื่น|แสน|ล้าน|ร้อย|พัน)|ศาลา|\bhouse\b/i;
/** Words that put the scene in the dark. "คืนเงิน" and "คืนของ" give something back. */
const NIGHT = /กลางคืน|ค่ำ|(?:ยาม|เมื่อ|ทั้ง|ทุก|กลาง|ใน)คืน|คืน(?:นั้น|นี้|หนึ่ง|วันที่|เดือน|ก่อน|แรก|สุดท้าย|เดียว)|ดึก|(?<!หน้า)มืด|ป่า(?:ช้า|ลึก|ทึบ|ดิบ)|กลางป่า|(?:พระ|ดวง|แสง)จันทร์|เงา(?:ดำ|มืด|ปริศนา)|ผี(?!เสื้อ)|วิญญาณ|สุสาน|\b(?:night|midnight|moon|ghost|haunted|graveyard)\b/i;

/** Simple pictures behind a line that names no event: a price tag, a clock, rain…
 * The last pattern is what the pictures were chosen by before looks were numbered. */
const SCENES: readonly (readonly [string, readonly NonNullable<Direction>[], RegExp, RegExp?])[] = [
  ["book", ["archive"], /บันทึก|หนังสือ|สมุด|เอกสาร|จดหมาย/],
  ["harbour", ["archive"], /เรือสินค้า|เรือสำเภา|ท่าเรือ|เมืองท่า|จอดเต็มท่า|merchant ships?|harbou?r/i],
  ["river", ["archive"], RIVER, /เรือ(?!น)|น้ำ|ฝั่ง|ท่า|ทะเล|river|boat/i],
  ["house", ["archive"], HOUSE, /บ้าน|ห้อง|ประตู|ศาลา|หน้าต่าง|เรือน|house|window/i],
  ["house", ["night"], /บ้าน|ห้อง|ประตู|ศาลา|หน้าต่าง|เรือน|house|window/i],
  ["hills", ["archive"], /(?:ภู|เทือก|ทิว|หุบ|เชิง)เขา|บนดอย|\b(?:mountains?|hills?)\b/i, /$^/],
  ["moon", ["night", "archive"], NIGHT, /$^/],
  ["sleep", ["wellness"], /นอน|พักผ่อน|sleep/i],
  ["price", ["editorial", "product"], /ราคา|บาท|ส่วนลด|ลดเหลือ/],
  ["battery", ["editorial", "product"], /ชาร์จ|แบตเตอรี่/],
  ["glass", ["editorial", "product"], /แก้ว|มิลลิลิตร|ขวด|น้ำดื่ม/],
  ["scale", ["editorial", "product"], /กรัม|น้ำหนัก|กิโล/],
  ["rain", ["editorial", "product"], /ฝน|พายุ/],
  ["clock", ["editorial", "product"], /เวลา|นาที|ชั่วโมง|วินาที|นาฬิกา/],
  ["city", ["editorial"], /เมือง|ตึก|อาคาร|กรุงเทพ|city|town/i],
];
export function sceneSubject(direction: Direction, text: string): string | undefined {
  const firstLook = isFirstLookText(), copy = firstLook ? text : pictureWords(text);
  const found = SCENES.find(([, directions, words, before]) => !!direction && directions.includes(direction) && (firstLook ? before ?? words : words).test(copy))?.[0];
  if (found || firstLook || direction !== "night" && direction !== "archive") return found;
  const hour = spokenClock(copy)?.hour ?? 12;
  return hour >= 19 || hour < 5 ? "moon" : undefined;
}
/** Whether a scene shows this as well: a house by the river has both. */
export const sceneHas = (subject: "house" | "river", direction: Direction, text: string): boolean =>
  SCENES.some(([name, directions, words]) => name === subject && !!direction && directions.includes(direction) && words.test(pictureWords(text)));

/** The place of an old story named only in the last of three phrases or more: its picture would stand over all that was said before. */
function namedLast(direction: Direction, text: string): boolean {
  if (direction !== "archive" || isFirstLookText()) return false;
  const phrases = text.split(/\s+/u).filter(phrase => (phrase.match(/\p{L}/gu)?.length ?? 0) > 3);
  return phrases.length > 2 && phrases.findIndex(phrase => sceneSubject(direction, phrase)) === phrases.length - 1;
}

/**
 * What a clip style's own card would draw for these words, or null when it knows no
 * fitting picture and would fall back to a generic one. Keep the footage on null.
 * `context` is the copy of the neighbouring cards, in order, this one included.
 */
export function clipArtSubject(direction: Direction, text: string, context: readonly string[] = []): string | null {
  const full = text.trim();
  if (!direction || !full) return null;
  return (direction === "archive" ? archiveEvent(full) : undefined)
    ?? motionAction(direction, full) ?? motionSubject(direction, full, context)
    ?? (direction === "illustrated" ? doodleProp(full, true) : undefined)
    ?? (namedLast(direction, full) ? undefined : sceneSubject(direction, full)) ?? null;
}
