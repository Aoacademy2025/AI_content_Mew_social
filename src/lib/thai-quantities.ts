// Timed captions and cards use the same span. Keep a range and its qualifier
// together without crossing a line or scanning arbitrarily long digit runs.
const GAP = String.raw`[^\S\r\n]{0,4}`;
const NUMBER = String.raw`[+−-]?(?:[0-9๐-๙][0-9๐-๙,]{0,19}(?:\.[0-9๐-๙]{1,12})?|(?:ศูนย์|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|เอ็ด|ยี่|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน){1,18})`;
const QUALIFIER = "สูงสุด|ต่ำสุด|เริ่มต้น|มากกว่า|น้อยกว่า|อย่างน้อย|อย่างมาก|ไม่เกิน|ไม่ถึง|ขั้นต่ำ|ขั้นสูง|เกิน|ต่ำกว่า";
// Short units must not capture the beginning of an unrelated word (3 วิธี).
const UNIT = String.raw`วินาทีแรก|วินาที|วิว|วิ(?=$|[\s.,!?:;…ฯ]|แรก|ต่อ|สุดท้าย)|ดาว(?!น์โหลด|เทียม|ตก)|ครั้ง|เรื่อง|กล่อง|สี(?!่|น)|สัปดาห์|กิโล(?:กรัม|เมตร)?|กรัม|มิลลิลิตร|ลิตร|ระดับ|เที่ยว|แห่ง|หลักฐาน|นาที|ชั่วโมง|ชม\.?|บาท|%|เปอร์เซ็นต์|เท่า|ข้อ|ขั้นตอน|ขั้น|ตอน|เล่ม|หน้า|คน|ชิ้น|วัน|เดือน|ปี|แอป|คลิก|ซีน|องศา|dB|LUFS`;
const QUANTITY = new RegExp(
  String.raw`(?<![0-9๐-๙,.])(?:(?:${QUALIFIER})${GAP})?${NUMBER}(?:${GAP}(?:[-–—]|ถึง)${GAP}${NUMBER})?${GAP}(?:(?:ล้าน|แสน|หมื่น|พัน)${GAP})?(?:${UNIT})`,
  "giu",
);

export function motionQuantities(text: string): RegExpMatchArray[] {
  return [...text.matchAll(QUANTITY)];
}
