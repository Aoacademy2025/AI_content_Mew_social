/** Shared by automatic inserts, AutoMix and caption overlays. Classify the
 * whole narration once. A date, duration or number alone never sets a genre. */
import { isFirstLookText } from "./look";

export type NarrativeMotionDirection = "night" | "archive" | "editorial";

export function narrativeMotionDirection(text: string, style?: unknown): NarrativeMotionDirection | undefined {
  // Story cards came with the numbered looks.
  if (isFirstLookText()) return undefined;
  const id = typeof style === "string" ? style : "";
  if (/thai-ghost|true-crime|myth-folklore|dark-story|horror|^(?:clip-)?mystery$/iu.test(id)) return "night";
  if (/chronicle|diorama|thai-history|biography|era-comparison|timeline-fast-recap/iu.test(id)) return "archive";
  if (/life-drama|human-drama/iu.test(id)) return "editorial";

  // ASR and subtitle splits often put spaces inside Thai compounds.
  const thai = text.replace(/\s+/gu, "");
  // A crime report expressed as a rate, or a sales record for a horror
  // film, is still data. A story style explicitly chosen above wins.
  if (/(?:สถิติ|อัตรา|รายได้|ยอดขาย|ส่วนแบ่งตลาด|ผลสำรวจ|ผลวิจัย|ยอดวิว).{0,60}[\d๐-๙](?:%|เปอร์เซ็นต์|ล้านบาท|เท่า)/u.test(thai)
    && !/คืนนั้น|เรื่องเล่า|เล่าขาน|คืนเกิดเหตุ/u.test(thai)) return undefined;
  if (/(?:เรื่อง|เล่า|เจอ|เห็น|ตำนาน)ผี(?!เสื้อ)|ผี(?:ไทย|สิง|หลอก|บ้าน|ปอบ|กระสือ|ตายโหง|อำ)|บ้านร้าง|วิญญาณ|ลี้ลับ|สยองขวัญ|เรื่องสยอง|ขนหัวลุก|หลอน|อาถรรพ์|แม่นาค|นางตานี|กระสือ|ป่าช้า|สุสานร้าง|ฆาตกร|คดี(?:ปริศนา|สะเทือนขวัญ|คนหาย|ที่เกิดขึ้น)|สืบสวนคดี|พบศพ|เหยื่อราย|ผู้ต้องสงสัย/u.test(thai)
    || /\b(?:ghost stor(?:y|ies)|haunted|horror|supernatural|true crime|murder mystery|serial killer)\b/iu.test(text)) return "night";
  if (/ประวัติศาสตร์|พงศาวดาร|กรุงศรีอยุธยา|เสียกรุง|อาณาจักร|ราชวงศ์|รัชกาลที่|สมัย(?:กรุง|อยุธยา|สุโขทัย|โบราณ)|ยุคโบราณ|สงครามโลก|กองทัพ|โบราณคดี|ชีวประวัติ/u.test(thai)
    || /\b(?:historical|ancient kingdom|dynasty|world war|biography)\b/iu.test(text)) return "archive";
  if (/เรื่องราวชีวิต|ละครชีวิต|ชีวิตจริงของ|ดราม่าชีวิต|จากไปตลอดกาล|ลมหายใจสุดท้าย|จดหมายฉบับสุดท้าย|ไม่มีวันกลับมา|ไม่ได้เจอ(?:พ่อ|แม่|ลูก)|สูญเสีย(?:พ่อ|แม่|ลูก|คนรัก)/u.test(thai)
    || /\b(?:family drama|life story|last goodbye)\b/iu.test(text)) return "editorial";
  // Weaker cues need both a setting and an event. Avoid classifying an
  // ordinary schedule, a shop's hours or a tutorial as a dramatic story.
  if (/(?:คืนนั้น|กลางดึก|เที่ยงคืน|ตี[๑-๕1-5]|ตีหนึ่ง|ตีสอง|ตีสาม|ตีสี่|ตีห้า|ยามวิกาล|[0๐]?[0-5๐-๕][:.][0-5๐-๕][\d๐-๙])/u.test(thai)
    && /เสียง(?:เคาะ|ฝีเท้า|กรีดร้อง|กระซิบ)|เคาะประตู|เงา(?:ดำ|คน|ปริศนา)|ไม่มีใครอยู่|หายตัว|ตามหลอก|เปิดเอง/u.test(thai)) return "night";
  return undefined;
}

// A duration ("ใช้เวลา 30 นาที") is distinct from a clock reading
// ("เวลา 02:30 น."). Strip only for detecting a metric, never for display.
const DATE = /(?:พ\.?\s*ศ\.?|ค\.?\s*ศ\.?|ปี)\s*[\d๐-๙]{4}(?![\d๐-๙])|(?:วันที่\s*)?[\d๐-๙]{1,2}\s*(?:ม\.ค\.|ก\.พ\.|มี\.ค\.|เม\.ย\.|พ\.ค\.|มิ\.ย\.|ก\.ค\.|ส\.ค\.|ก\.ย\.|ต\.ค\.|พ\.ย\.|ธ\.ค\.|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม)|วันที่\s*[\d๐-๙]{1,2}/gu;
// A decimal after เวลา can still be a duration or a reduction ("ลดเวลา
// 12.50%"). Never remove the first two digits of a longer decimal.
const CLOCK = /(?:ตอน|เวลา|บ่าย|ตี)\s*[\d๐-๙]{1,2}\.[\d๐-๙]{2}(?![\d๐-๙]|\s*(?:วิ|นาที|ชั่วโมง|ชม\.?|%|เปอร์เซ็นต์|เท่า|วัน(?!นี้|นั้น)|เดือน|ปี))|[\d๐-๙]{1,2}:[\d๐-๙]{2}(?::[\d๐-๙]{2})?|[\d๐-๙]{1,2}(?:\.[\d๐-๙]{2})?\s*(?:โมง(?:เช้า|เย็น)?|ทุ่ม|น\.|am\b|pm\b)|(?:ตี|บ่าย)\s*[\d๐-๙]{1,2}/giu;

export function stripNonMetricDatesAndClockTimes(text: string): string {
  return text.replace(DATE, " ").replace(CLOCK, " ").replace(/\s+/gu, " ").trim();
}
