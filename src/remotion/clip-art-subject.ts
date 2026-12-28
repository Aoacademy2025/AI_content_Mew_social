import type { MotionBrandCi } from "../lib/motion-broll-catalog";
import { motionAction, motionSubject } from "./MotionAction";
import { archiveEvent } from "./archive-art";
import { isFirstLookText } from "../lib/look";
import { pictureWords } from "./picture-words";
import { doodleProp } from "./study-doodle";

type Direction = MotionBrandCi["direction"];

/** Simple pictures behind a line that names no event: a price tag, a clock, rain… */
const SCENES: readonly (readonly [string, readonly NonNullable<Direction>[], RegExp])[] = [
  ["book", ["archive"], /บันทึก|หนังสือ|สมุด|เอกสาร|จดหมาย/],
  ["harbour", ["archive"], /เรือสินค้า|เรือสำเภา|ท่าเรือ|เมืองท่า|จอดเต็มท่า|merchant ships?|harbou?r/i],
  ["river", ["archive"], /เรือ(?!น)|น้ำ|ฝั่ง|ท่า|ทะเล|river|boat/i],
  ["house", ["night", "archive"], /บ้าน|ห้อง|ประตู|ศาลา|หน้าต่าง|เรือน|house|window/i],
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
  const copy = isFirstLookText() ? text : pictureWords(text);
  return SCENES.find(([, directions, words]) => !!direction && directions.includes(direction) && words.test(copy))?.[0];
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
    ?? (direction === "illustrated" ? doodleProp(full) : undefined)
    ?? sceneSubject(direction, full) ?? null;
}
