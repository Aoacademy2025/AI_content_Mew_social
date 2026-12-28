import { isFirstLookText } from "../lib/look";
import type { MotionTemplateConfig } from "../lib/motion-broll-catalog";
import { baseGraphemeCount } from "../lib/card-line-budget";
import { lineCuts } from "../lib/phrase-breaks";
import { currencySign } from "../lib/spoken-price";
import { spokenClock, type SpokenClock } from "../lib/thai-clock";
import { readableEarly, startsLate, withoutOwnMark } from "../lib/waiting-rows";
import { AMOUNT_SOFT, amountSaid } from "./amount-said";
import { boardStepArt, paintBoardStep } from "./board-step-art";
import { breakLines } from "./motion-lines";
import { motionClock } from "./motion-reveal";
import { headingAfterMs } from "./number-scene-picture";
import { pictureWords } from "./picture-words";

type Paint = string | CanvasGradient;
const { PI, sin, cos, pow, abs } = Math;
const TAU = 2 * PI;
const ink = "#191827",
  white = "#fffef6";
const sat = (v: number) => Math.min(1, Math.max(0, v));
const ease = (v: number) => 1 - (1 - v) ** 3;
const back = (v: number) => 1 + 2.45 * (v - 1) ** 3 + 1.45 * (v - 1) ** 2;
const smooth = (v: number) => v * v * (3 - 2 * v);
const random = (n: number) => (((sin(n * 76.13) * 391.56) % 1) + 1) % 1;

// Split where a line may break: never inside a word, an amount or a name.
function divide(value: string, ratio = 0.5): [string, string] {
  const target = ratio * value.length;
  let best = 0;
  let penalty = Infinity;
  for (const { index, cost: tears } of lineCuts(value)) {
    const prefix = value.slice(0, index).trimEnd();
    // Keep short Thai connectors with the phrase they introduce, and prefer an
    // authored pause near the intended break over a word inside the phrase.
    const cost =
      abs(index - target) + tears * value.length * 0.6 +
      (/(?:ที่|เพื่อ|หรือ|และ|แต่|จน|ภายใน|พร้อม|ทั้ง)$/u.test(prefix) ? 6 : 0) -
      (/\s/u.test(value[index - 1]) ? Math.min(4, value.length * 0.14) : 0);
    if (cost < penalty) {
      best = index;
      penalty = cost;
    }
  }
  return best ? [value.slice(0, best).trim(), value.slice(best).trim()] : [value, ""];
}

// Only words that can mean nothing else. When a word needs a second one to be sure, it is asked for.
const PROPS = {
  mic: /อัด(?:เสียง|พอดแคสต์)|ไมค์|ไมโครโฟน|พากย์|พอดแคสต์|podcast|เสียงพูด/iu,
  notebook: /จด(?!หมาย|ทะเบียน)|เขียน(?!โค้ด|โปรแกรม|เว็บ|แอป|แบบ)|(?<!ห้อง)สมุด|(?<!ถุง|แก้ว|หลอด|กล่อง|จาน|ลัง)กระดาษ(?!ทิชชู|ชำระ|ทราย|ฟอยล์|ห่อ|เช็ด|ซับ|ลัง|รอง)|ลายมือ/u,
  camera: /ถ่าย(?=รูป|ภาพ|คลิป|วิดีโอ|วีดีโอ|หนัง|ทำ|แบบ|เซลฟี|สินค้า|คอนเทนต์|รีวิว|งาน|ด้วย|ใหม่|เลย|เสร็จ|ให้)|(?:เริ่ม|ก่อน|วัน|กอง|ทีม|ฉาก|มุม)ถ่าย|(?:รูป|ภาพ)ถ่าย|(?<!ส่อง|ข้าว)กล้อง(?!จุลทรรศน์|·|ดูดาว|ส่อง|ผ่าตัด|วงจรปิด)|(?:วิดีโอ|วีดีโอ|video)(?!\s*(?:คอล|เกม|call|game))|คลิป(?!หนีบ|เสียง|บอร์ด)/iu,
  laptop: /คอมพิวเตอร์|(?<!ค่า|แอร์|เทเล)คอม(?=$|[\s\d]|พัง|ช้า|ค้าง|เครื่อง|ใหม่|เก่า|ตัว|ตั้งโต๊ะ|เล่นเกม|ทำงาน|และ|หรือ|แล้ว)|โน้?๊?ตบุ๊?[กค]|แล็?ปท็?อป|(?:เขียน|พิมพ์)โค้ด|(?:เขียน|ลง|ใช้)โปรแกรม(?!ทัวร์|เที่ยว|ออกกำลัง)|โปรแกรม(?:เมอร์|คอม|บัญชี|ตัดต่อ|แต่งรูป|สำเร็จรูป)|เว็บ(?!ตูน)|เทมเพล[ตท]|(?:ใช้|วาง|มี|ทำ|สร้าง)ระบบ(?!ขนส่ง|น้ำ|ไฟ|ประสาท|ย่อย|ภูมิ)|ระบบ(?:คอม|หลังบ้าน|ออนไลน์|อัตโนมัติ|บัญชี|จอง|สต็?อก|ร้าน|ไอที|สมาชิก|\s*(?:AI|เอไอ|POS|CRM))|ออนไลน์|\bAI\b|เอไอ|excel/iu,
  phone: /มือถือ(?!ดาบ|ปืน|ไม้|ถุง|ไมค์|ธง|ดอก|แก้ว|ร่ม)|โทรศัพท์|แอป|สแกน(?=จ่าย|คิว|\s*qr|โค้ด|เพื่อ|เลย|ดู|รับ|ได้)|แช[ทต]|โทร(?=หา|ไป|มา|กลับ|คุย|เข้า|สั่ง|ถาม|นัด|จอง|เลย|\s|\d|$)|(?<!ออน)ไลน์(?!แมน)|สมาร์[ตท]โฟน|ไอโฟน/iu,
  parcel: /พัสดุ|(?<!ข้าว|นม|อาหาร|น้ำ)กล่อง(?!ข้าว|อาหาร|โฟม|ยา|เครื่องมือ|นม)|แพ็[กค](?=ของ|สินค้า|กล่อง|พัสดุ|ส่ง|ออ(?:ร์)?เดอร์|ลง|ให้|เอง|$|\s)|ส่งของ(?!ขวัญ)|(?<!กรม|การ|ระบบ)ขนส่ง(?!สาธารณะ|มวลชน|ออกซิเจน|เลือด|สาร)/u,
  bag: /ซื้อ(?!เวลา|ใจ|หุ้น|กองทุน|ประกัน|บ้าน|คอนโด|ที่ดิน|รถ|ขาย|เสียง|หวย|ลอตเตอรี่|สลาก|ทอง|ตั๋ว|หนังสือ|กาแฟ|ชา|ข้าว|อาหาร|คอร์ส|โฆษณา|แอด|มือถือ|โทรศัพท์|กล้อง|คอม|โน้|ยา)|(?<!โต้|โต|เวิร์[กค])ช้อป|(?:ไป|เดิน|จ่าย|แวะ)ตลาด|ตลาด(?:นัด|สด|เช้า|เย็น|น้ำ(?!มัน|ตาล))|กระเป๋า(?!เงิน|สตางค์|ตัง|หนัก|ฉีก|แบน|แห้ง|รถ|เดินทาง|กางเกง|เสื้อ|ปัสสาวะ)|(?<!นั่ง)ห้าง|ของขวัญ/u,
  cash: /เงิน|บาท|ขาย|กำไร|ขาดทุน|จ่าย(?!ตลาด)|ราคา|รายได้|หนี้|ยอด(?:เงิน|ขาย|โอน|เข้า|สั่งซื้อ|จ่าย|ชำระ|หนี้|บิล|ค้าง)|ออม(?!แรง)|[฿$]/u,
  bowl: /(?<!เ)กิน(?=ข้าว|อาหาร|มื้อ|อะไร|อิ่ม|อร่อย|ดึก|เย็น|เช้า|เที่ยง|เส้น|ก๋วย|บะหมี่|มาม่า|ราเมน|คลีน|จุ|เผ็ด|ร้าน|ที่ร้าน|$|\s)|อาหาร(?!เป็นพิษ)|(?<!นา|ปลูก|ต้น|เกี่ยว|รวง|เมล็ด|ขาย)ข้าว(?!เกรียบ|หลาม|เปลือก|สาร)|ก๋วยเตี๋ยว|(?<!น้ำ)ต้ม(?!น้ำ|กาแฟ|ขวด|จุก|ยา)|เมนู(?!ตั้งค่า|บน|ใน|ด้าน|หลัก)|บะหมี่|ซุป|มื้อ/u,
  cup: /(?<!สี|กาก|ผง)กาแฟ|(?<!มือ|เท้า|ขา|แขน|รา)ชา(?:เขียว|เย็น|นม|ร้อน)|คาเฟ่|ลาเต้/u,
  book: /อ่าน(?!แช[ทต]|ไลน์|ข้อความ|คอมเมน|ข่าว|รีวิว)|หนังสือ(?!เดินทาง|พิมพ์|สัญญา|รับรอง|ค้ำ|มอบ)|เรียน(?!ขับ|ทำอาหาร|ดำน้ำ|ว่ายน้ำ|เต้น|ร้อง|มวย|ดนตรี|ตัดต่อ|ถ่าย)|(?<!ผล)สอบ(?!บัญชี)|ตำรา|ห้องสมุด/u,
  van: /(?:นัด|เรียก|รอ)รถ(?=\s*(?:flash|แฟลช|kerry|เคอรี่|j&t|spx|dhl|ninja|นินจา|ไปรษณีย์|ขนส่ง|(?:มา)?(?:รับ|ส่ง)(?:ของ|พัสดุ)))|นัดรถ|รถ(?:ขนส่ง|(?:รับ|ส่ง)(?:ของ|พัสดุ))/iu,
  car: /ขับรถ(?!เมล์|บรรทุก|ไฟ|มอ|ตู้|สิบล้อ|ไถ|จักร|เครื่อง|บัส|ทัวร์)|(?<!ขับ|ล้อ|รอย|รอบ|รอ|นั่ง|ขึ้น|ต่อ|ที่จอด)รถ(?=$|\s|ยนต์|สี|เก๋ง|ติด|คัน|ใหม่|เก่า|ป้ายแดง|มือสอง|เสีย|พัง|ชน|หาย|เอง|ส่วนตัว|ไป|กลับ|ออก|ราคา|ให้|ดี|สวย|หรู|แรง|ช้า|เร็ว|ก่อน|แล้ว|ทุก|จะ|ของ|ที่|จอด|สตาร์ท|น้ำมันหมด)|(?:ล้าง|จอด|ผ่อน|เช่า|ออก|ซ่อม|ที่จอด)รถ(?!เข็น|ไฟ|มอ|จักร|ตู้|บรรทุก|บัส|ทัวร์|เมล์|เครื่อง)/u,
  house: /(?<!หลัง|งาน|ขนม)บ้าน(?!เรา(?=$|\s))/u,
  clock: /(?:เสีย|ประหยัด|ไม่มี|มี|ใช้|หมด|ตรง|เหลือ|ลด|จัด|บริหาร|คุ้ม|ตาม|ถึง|กำหนด|ดึง|ซื้อ|เซฟ|เปลือง|รักษา|แบ่ง|หา|คืน|จับ|ตั้ง|ทัน|กับ|ให้|เท่ากับ|คือ|ขอ|รอ)เวลา|เวลา(?=$|\s|ไป|หาย|ไหน|ผ่าน|เหลือ|หมด|เดิน|ทำงาน|พัก|นอน|เปิด|ปิด|เท่าไ|·|กี่|น้อย|มาก|ไม่|คือ|เป็น|ต่างหาก|\d)|นาฬิกา|ชั่วโมง|นาที|ตื่น|เข้านอน|(?:มา|ตื่น|ไป|เข้างาน|เข้าเรียน|ออก)สาย|สาย(?:แล้ว|ตลอด|ทุก)|ทันไหม/u,
} as const;
/** What a story about nature is about. The guide points at it; nobody carries it and no step is done with it. */
const NATURE = {
  hole: /หลุมดำ|\bblack\s?holes?\b/iu,
  planet: /ดาว(?:เคราะห์|อังคาร|เสาร์|พฤหัส|ศุกร์|พุธ|ยูเรนัส|เนปจูน)|อวกาศ|(?<!นาง|นางงาม)จักรวาล|เอกภพ|กาแล็?กซี่?|ระบบสุริยะ/u,
  moon: /(?:ดวง|(?<!ไหว้|ขนมไหว้)พระ)จันทร์(?!ทรา)|จันทรุปราคา|จันทร์เสี้ยว/u,
  sunset: /(?:พระ|ดวง)อาทิตย์(?:ตก|ขึ้น|ลับ|กำลังตก)|ตะวันตกดิน|(?:ตอน|ยาม)เย็น(?=.*ฟ้า.*สี(?:ส้ม|แดง))|(?:ท้อง)?ฟ้า(?:เป็น|กลายเป็น)?สี(?:ส้ม|แดง)|แสง(?:อาทิตย์|แดด|ตะวัน).*สี(?:ส้ม|แดง)|🌅|🌇/u,
  sky: /ท้องฟ้า|ทำไมฟ้า(?=ถึง|เป็น|จึง)|(?<![ก-๎])ฟ้า(?=ถึง|เป็นสี|ใส)|สีฟ้ากระจาย/u,
  sun: /แสงแดด|(?:พระ|ดวง)อาทิตย์|(?<!กัน|บัง|หลบ|เลี่ยง|ตาก)แดด(?!เดียว)/u,
  eye: /(?<![ก-๎])ตา(?:เรา|คน(?=เรา|มอง|เห็น|รับ))|ดวงตา|นัยน์ตา|จอ(?:ประสาท)?ตา|สายตา(?=เรา|คน|สั้น|ยาว|เอียง|ล้า)|(?:ปวด|แสบ|เคือง)ตา/u,
  half: /(?:เหลือ|ลดลง|หายไป)(?:อยู่)?(?:แค่|เพียง)?ครึ่ง(?:เดียว|หนึ่ง|นึง)/u,
  piggy: /ออม(?!แรง|ชอม)|หยอดกระปุก|กระปุก(?:ออมสิน|หมู)/u,
} as const;
export type DoodleProp = keyof typeof PROPS | keyof typeof NATURE;

const EARNS = /กำไร|รายได้|ขาย|ออม|ยอด(?:เงิน|โอน|เข้า)|เงิน(?:เก็บ|เหลือ|เข้า|เดือน|ฝาก)|(?:เก็บ|ได้|มี)เงิน/u;
const SPENDS = /จ่าย|เสีย|ค่า|ราคา|\d\s*บาท|[฿$]|ผ่อน|เช่า|หนี้|ขาดทุน/u;
/** What a figure may hold in its arms. Money there says it was earned: a price or a payment shows the next thing named. */
export function heldProp(copy: string): DoodleProp | null {
  const kind = doodleProp(copy), text = pictureWords(copy);
  if (kind !== "cash" || EARNS.test(text) || !SPENDS.test(text)) return kind;
  return doodleProp(copy.replace(new RegExp(PROPS.cash, "gu"), said => "·".repeat(said.length)));
}

/** Where a story takes place: cards after the one that named it, with no thing of their own, are still there. */
export function doodleScene(before: readonly string[]): DoodleProp | null {
  return [...before].reverse().map(text => doodleProp(text, true)).find(kind => kind === "hole" || kind === "planet" || kind === "moon") ?? null;
}
/** "…40 / นาที อากาศหนาว": a unit left at the head of the next card belongs to the number before it. */
const LEFT_UNIT = /^\s*(?:นาที|ชั่วโมง|บาท|วินาที)(?=\s)/u;
/** The thing a phrase is about, or null when it names none this style can draw. */
export function doodleProp(copy: string, nature = false): DoodleProp | null {
  // "ก่อนใช้แอป" tells of the time without it.
  const plain = nature && !isFirstLookText() ? copy.replace(LEFT_UNIT, said => "·".repeat(said.length)) : copy;
  const text = pictureWords(plain).replace(/ก่อน(?:จะ|ที่จะ)?(?:ใช้|มี|รู้จัก)\s*(?:แอป|ระบบ|โปรแกรม|เทมเพล[ตท]|เว็บ|มือถือ|AI|เอไอ)/giu, said => "·".repeat(said.length));
  const absent = text.search(/ไม่(?:ต้อง|ใช้|มี|พก|เคย|ใช่)|เลิก|หยุด|ไร้/u);
  let found: DoodleProp | null = null;
  let first = Infinity;
  const known: Partial<Record<DoodleProp, RegExp>> = nature && !isFirstLookText() ? { ...NATURE, ...PROPS } : PROPS;
  for (const kind of Object.keys(known) as DoodleProp[]) {
    const at = text.search(known[kind]!);
    if (at >= 0 && at < first && (absent < 0 || at < absent)) {
      first = at;
      found = kind;
    }
  }
  return found;
}

const BAD = /แย่(?!ง)|เหนื่อย|ขาดทุน|เงียบ(?!สงบ)|(?<!เ|เร็วกว่า|ค่อยๆ)ช้า(?!ง|\s*ๆ)|แพง|เครียด|ปวด|พัง(?!งา)|หนี้|เสีย(?!ง|บ|ม|สละ)|ล้มเหลว|ลำบาก|วุ่น|ยุ่ง|เบื่อ|ท้อ(?!ง)|เศร้า|ขี้เกียจ|เจ็บ|โดนโกง|หมดแรง|ร้องไห้|ยังไม่(?!สาย)|(?<!อย่า|ไม่)ลืม(?!ตา)|ไม่(?:ทัน|ไหว|เสร็จ|พอ|ดี|ออก)|ไม่ได้(?=$|\s|เลย|สัก|ผล|นอน|กิน|พัก|กำไร|เงิน|เรื่อง)|ไม่มี(?=เงิน|เวลา|ลูกค้า|แรง|งาน|ที่|คน|กำลัง|โอกาส|ทาง|ความสุข|$|\s)|(?:เงิน|ของ|ลูกค้า|ยอด|ข้อมูล|กำไร|ไฟล์|กระเป๋า|มือถือ|คน)หาย|หาย(?:เงียบ|เกลี้ยง)|หาย(?=$|\s)|(?<!ฝน|หิมะ|อาทิตย์|ตะวัน|น้ำ)ตก(?=$|\s)/u;
const RELIEF = /ไม่ต้อง|ไม่(?:เหนื่อย|เครียด|ปวด|แพง|ช้า|ยุ่ง|เบื่อ|พัง|เจ็บ|เสีย(?!ง))|ไม่มี(?:ค่า|ดอกเบี้ย|หนี้|ปัญหา|ผลข้างเคียง|สาร|ขั้นต่ำ|ข้อผูกมัด)|(?:เครียด|ปวด|เหนื่อย|เจ็บ|เบื่อ|หนี้).{0,4}(?:หาย|หมดไป|ลดลง)|หาย(?:เครียด|ปวด|เหนื่อย|เมื่อย|ง่วง|เจ็บ|เบื่อ|เศร้า)/u;
const GOOD = /(ไม่(?:ค่อย|ได้)?)?(?:ดีขึ้น|เร็วขึ้น|(?<!เหนื่อย|ป่วย|พัง|ลืม|เสีย|แตก|ขาด|หลง|โกรธ|เบื่อ|ร้อน|อ้วน|แพ้|ล้ม|หลอก)ง่าย|สบาย|กำไร|สำเร็จ(?!รูป)|ขายดี|สนุก|หายดี|แข็งแรง|ชนะ|รวย|ทันที|ประหยัด|ลงตัว|คล่อง|ยิ้ม(?!ไม่)|หัวเราะ(?!ไม่)|มีความสุข|ภูมิใจ|ดีใจ|สดใส)/u;
/** How the speaker feels about a phrase, when the words say so. */
export function doodleMood(copy: string): "sad" | "happy" | null {
  const text = pictureWords(copy);
  if (RELIEF.test(text)) return "happy";
  const good = text.match(GOOD);
  if (good) return good[1] ? "sad" : "happy";
  return BAD.test(text) ? "sad" : null;
}

const TIME_WORDS = /^(?:แต่|ส่วน)?\s*(?:เมื่อก่อน|แต่ก่อน|สมัยก่อน|ก่อนหน้านี้|ก่อน(?:ใช้|ทำ|ปรับ|แก้|เรียน)?|ตอนนี้|เดี๋ยวนี้|ทุกวันนี้|วันนี้|ปัจจุบัน|หลัง(?:จาก|ใช้|ทำ|ปรับ|แก้|เรียน)?|แบบเดิม|แบบใหม่|ของเดิม|ของใหม่|เดิมที|(?:ปี|เดือน|อาทิตย์|สัปดาห์)(?:ที่แล้ว|ก่อน|นี้)|before|after)(?=\s|[^\p{L}\p{M}]|\p{L})/iu;

/** "ก่อนใช้แอป…": the word leans on what it is before. Standing apart it would turn the meaning. */
const LEANING_TIME = /(?<!เมื่อ|สมัย|ปี|เดือน|อาทิตย์|สัปดาห์)(?:ก่อน|หลัง)(?:จาก|ใช้|ทำ|ปรับ|แก้|เรียน)?$|^(?:before|after)$/iu;
/** The time word that opens one side of a comparison, when it can stand on its own. */
export function timeHead(text: string): string {
  const lead = TIME_WORDS.exec(text)?.[0] ?? "";
  const rest = text.slice(lead.length);
  if (rest.trim().length < 2) return "";
  const leans = !isFirstLookText() && /^[\p{L}\p{M}]/u.test(rest) && LEANING_TIME.test(lead.trim()) && !/^แต่ก่อน$/u.test(lead.trim());
  return leans ? "" : lead;
}

const EARLIER = /^(?:แต่|ส่วน)?\s*(?:เมื่อก่อน|สมัยก่อน|ก่อน|แบบเดิม|ของเดิม|เดิม|(?:ปี|เดือน|อาทิตย์|สัปดาห์)(?:ที่แล้ว|ก่อน)|before)/iu;
const LATER = /^(?:แต่|ส่วน|พอ)?\s*(?:ตอนนี้|เดี๋ยวนี้|ทุกวันนี้|วันนี้|ปัจจุบัน|หลัง|แบบใหม่|ของใหม่|(?:ปี|เดือน|อาทิตย์|สัปดาห์)นี้|after|now)/iu;
/** Desk work by hand is what a new way takes away. A thing made by hand is not. */
const BY_HAND = /(?:จด|เขียน|พิมพ์|กรอก|นับ|คิดเลข|คัดลอก)(?:ด้วย|เอง)?\s*มือ|(?:write|count|type|copy)\S* by hand/iu;
/** All was for nothing, and the thing is one's own in the end: said of one side alone, both tell who lost. */
const LOST = /ไม่(?:ได้|เหลือ)อะไร(?=เลย|สักอย่าง|กลับ|$|\s)|สูญเปล่า|เสียเปล่า/u;
const MESSY = /พันกัน|หา(?:ของ|อะไร)?(?:ก็)?ไม่เจอ|เละเทะ|เลอะเทอะ|รกรุงรัง/u;
const OWNED = /(?<!ไม่(?:ได้|เคย|มีวัน|มีทาง)?)เป็นของ(?:เรา|ตัวเอง|คุณ|ผม|ฉัน)/u;
type Mood = "sad" | "happy" | "calm";
/**
 * How the two sides of a comparison feel. One of them is the loser only when the words say so:
 * bad beside good, or a bad or good word in what is a before and an after. Otherwise both are calm.
 */
export function sideMoods(left: string, right: string): { left: Mood; right: Mood; turned: boolean } {
  if (isFirstLookText()) {
    const worse = doodleMood(right) === "sad" && doodleMood(left) !== "sad";
    return { left: worse ? "happy" : "sad", right: worse ? "sad" : "happy", turned: true };
  }
  // Good and bad in one breath is no clear word.
  const sure = (copy: string) => {
    if (LOST.test(copy) || MESSY.test(copy)) return "sad";
    if (OWNED.test(copy)) return "happy";
    const mood = doodleMood(copy);
    return mood === "happy" && BAD.test(pictureWords(copy).replace(RELIEF, " ").replace(GOOD, " ")) ? null : mood;
  };
  const [a, b] = [sure(left), sure(right)];
  const turned = EARLIER.test(left) && LATER.test(right);
  const eased = turned && !a && (b === "happy" || !b && BY_HAND.test(left) && !BY_HAND.test(right));
  if (a === "sad" && b !== "sad" && (b || turned || LOST.test(left)) || eased) return { left: "sad", right: "happy", turned };
  if (b === "sad" && a !== "sad" && (a || turned || LOST.test(right))) return { left: "happy", right: "sad", turned };
  return { left: "calm", right: "calm", turned };
}

function mix(a: string, b: string, amount: number) {
  return (
    "#" +
    [1, 3, 5]
      .map((i) =>
        Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - amount) + parseInt(b.slice(i, i + 2), 16) * amount)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
function foreground(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const n = parseInt(color.slice(i, i + 2), 16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.21 ? ink : white;
}

// Keep the paper texture still across frames and independent of render order.
let texture: HTMLCanvasElement | undefined;
function grain(ctx: CanvasRenderingContext2D) {
  if (typeof document === "undefined") return;
  if (!texture) {
    const tile = document.createElement("canvas");
    tile.width = 360;
    tile.height = 480;
    const surface = tile.getContext("2d");
    if (!surface) return;
    const pixels = surface.createImageData(360, 480);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const v = random(i),
        tone = v < 0.5 ? 0 : 255;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = tone;
      pixels.data[i + 3] = abs(v - 0.5) * 25;
    }
    surface.putImageData(pixels, 0, 0);
    texture = tile;
  }
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) ctx.drawImage(texture, i * 360, j * 480);
}

/** One object of this style on its own, standing on the origin, about 180 wide. */
export function paintDoodleProp(ctx: CanvasRenderingContext2D, kind: DoodleProp, seconds: number, brand: NonNullable<MotionTemplateConfig["brandCi"]>, words = ""): void {
  paintStudyDoodle(ctx, { templateId: "doodle.hook-character", themeId: "doodle-explainer", brandCi: brand, props: { title: words } } as MotionTemplateConfig, 0, false, undefined, { kind, seconds });
}

/** The caller owns the 540 × 960 transform. All beats use a five-second design timeline. */
type HookPart = { text: string; at: number };
const asks = (text: string) => /[?？]|^(?:ทำไม|ใคร(?!ๆ)|เมื่อไ(?:ร|หร่)|อะไร|ที่ไหน|อย่างไร|ยังไง)|(?:ไหม|มั้ย|หรือเปล่า|หรือยัง|ไหน|อะไร|ทำไม|ยังไง|อย่างไร|เท่าไ(?:ร|หร่)|เมื่อไ(?:ร|หร่))(?:คะ|ครับ|นะ|ดี|กัน|บ้าง)*[?？]?$/u.test(text.trim());
/** The phrases of a hook card in the second each is brought in, and the pages they share. */
export function hookPages(texts: readonly string[], story: string, clock: readonly number[], total: number): { parts: HookPart[]; pages: HookPart[][] } {
  // One sentence can hold several breaths. Space them by how much is said before each.
  const parts = texts.length > 1 ? texts.map((text, i) => ({ text, at: clock[i] }))
    : (() => {
      const said = story.split(/\s+/u).reduce<string[]>((out, word) => {
        const last = out[out.length - 1];
        const joins = last && (/[A-Za-z0-9๐-๙]$/u.test(last) || /^[A-Za-z0-9๐-๙]/u.test(word) || /^(?:ไหม|มั้ย|นะ|คะ|ค่ะ|ครับ|แล้ว|ๆ|[?？!]+)$/u.test(word) || last.length < 4);
        if (joins) out[out.length - 1] = last + " " + word;
        else out.push(word);
        return out;
      }, []);
      const speech = Math.max(0.6, total - clock[0] - 0.4);
      let before = 0, asked = false;
      return said.map((text, i) => {
        const part = before / Math.max(1, story.length), at = clock[0] + speech * part;
        before += text.length + 1;
        // The voice rests after a question, and its answer is not read before it is heard.
        asked ||= i > 0 && asks(said[i - 1]);
        if (asked) return { text, at: clock[0] + (total - clock[0]) * part + 0.12 };
        return { text, at: at <= clock[0] ? at : Math.max(0, at - 0.14) };
      });
    })();
  // Up to three phrases stand together; a longer script turns the page.
  const pages: HookPart[][] = [];
  for (const part of parts) {
    const page = pages[pages.length - 1];
    if (page && page.length < 3 && page.reduce((sum, item) => sum + item.text.length, 0) + part.text.length <= 46) page.push(part);
    else pages.push([part]);
  }
  return { parts, pages };
}

export function paintStudyDoodle(
  ctx: CanvasRenderingContext2D,
  config: MotionTemplateConfig,
  p: number,
  suppress: boolean,
  durationMs?: number,
  only?: { kind: DoodleProp; seconds: number },
): void {
  const c = ctx,
    props = config.props ?? config,
    brand = config.brandCi;
  const T = 5 * sat(p),
    ramp = (a: number, b: number, t = T) => sat((t - a) / (b - a));
  const cue = config.templateId === "cue.step-checklist";
  const primary = brand?.primaryColor?.toLowerCase() ?? (cue ? "#a3e635" : "#ef4444");
  const accent = brand?.accentColor?.toLowerCase() ?? "#facc15";
  const background = brand?.backgroundColor?.toLowerCase() ?? (cue ? "#0f172a" : "#fdf8ec");
  // The default inks have a brighter printed highlight than the flat brand swatches.
  const red = primary === "#ef4444" ? "#ff453e" : primary;
  const yellow = accent === "#facc15" ? "#ffda27" : accent;
  const paper = background === "#fdf8ec" ? "#fff6de" : background;
  const lime = primary === "#a3e635" ? "#bcff44" : foreground(primary) === white ? mix(primary, white, 0.45) : primary;
  const ice = accent === "#facc15" ? "#9ae6ff" : mix(accent, white, 0.45);
  const font = (brand?.fontFamily || "Kanit").replace(/['"\\]/g, "");
  const header = suppress ? "" : (props.headerText?.trim() ?? "");
  const title = props.title?.trim() ?? "",
    subtitle = props.subtitle?.trim() ?? "";
  const items = [...new Set((props.items ?? []).map((v) => v.trim()).filter(Boolean))].slice(0, 6);
  const badge = props.badgeText?.trim() ?? "";
  const scripted = props.copySource === "script";

  function group(x: number, y: number, s: number, r: number, fn: () => void, sy = s) {
    if (s === 0 || sy === 0) return;
    c.save();
    c.translate(x, y);
    c.rotate(r);
    c.scale(s, sy);
    fn();
    c.restore();
  }
  function fade(a: number, fn: () => void) {
    if (a <= 0) return;
    c.save();
    c.globalAlpha *= sat(a);
    fn();
    c.restore();
  }
  function paint(f?: Paint | null, s?: Paint | null, l = 3, path?: Path2D) {
    if (f) {
      c.fillStyle = f;
      if (path) c.fill(path);
      else c.fill();
    }
    if (s) {
      c.strokeStyle = s;
      c.lineWidth = l;
      if (path) c.stroke(path);
      else c.stroke();
    }
  }
  // Headless text measurement also runs without the browser Path2D API.
  function d(path: string, f?: Paint | null, s?: Paint | null, l?: number) {
    if (typeof Path2D !== "undefined") paint(f, s, l, new Path2D(path));
  }
  function line(path: string, s: Paint = ink, l = 4) {
    d(path, null, s, l);
  }
  function oval(x: number, y: number, a: number, b: number, f: Paint | null, s?: Paint, l?: number) {
    c.beginPath();
    c.ellipse(x, y, a, b, 0, 0, TAU);
    paint(f, s, l);
  }
  function disc(x: number, y: number, r: number, f: Paint | null, s?: Paint, l?: number) {
    oval(x, y, r, r, f, s, l);
  }
  function rect(x: number, y: number, w: number, h: number, f: Paint, r: number | number[] = 0, s?: Paint, l?: number) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    paint(f, s, l);
  }
  function grad(x: number, y: number, a: number, b: number, ...colors: string[]) {
    const g = c.createLinearGradient(x, y, a, b);
    colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
    return g;
  }
  function halo(x: number, y: number, r: number, color: string) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, color.slice(0, 7) + "00");
    disc(x, y, r, g);
  }
  function setFont(size: number, weight: number) {
    c.font = weight + " " + size + "px '" + font + "', 'Kanit', 'Noto Sans Thai', sans-serif";
  }
  function txt(
    v: string,
    x: number,
    y: number,
    size: number,
    max: number,
    f = ink,
    w = 800,
    s?: string | null,
    l = 1,
    depth = 0,
    align: CanvasTextAlign = "center",
    height = size * 1.16,
  ) {
    if (!v) return;
    c.save();
    setFont(size, w);
    c.textAlign = align;
    c.textBaseline = "alphabetic";
    const m = c.measureText(v),
      up = m.actualBoundingBoxAscent ?? size * 0.8,
      down = m.actualBoundingBoxDescent ?? size * 0.2;
    const scale = Math.min(1, max / (m.width + 1), height / Math.max(1, up + down));
    c.translate(x, y);
    c.scale(scale, scale);
    const a = (up - down) / 2;
    if (s) {
      c.lineWidth = l;
      c.strokeStyle = s;
      if (depth) c.strokeText(v, 0, a + depth);
      c.strokeText(v, 0, a);
    }
    c.fillStyle = f;
    c.fillText(v, 0, a);
    c.restore();
  }
  function star(x: number, y: number, r: number, f = white, s: string | null = null, spin = 0) {
    group(x, y, r / 20, spin, () => d("M0 -22 Q2 -2 18 0 Q2 2 0 22 Q-2 2 -18 0 Q-2 -2 0 -22Z", f, s, 2.8));
  }
  function dots(x: number, y: number, w: number, h: number, g: number, r: number, f: string) {
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.beginPath();
    for (let j = 0; j < h / g + 1; j++)
      for (let i = 0; i < w / g + 1; i++) {
        const a = x + (i + (j % 2) * 0.5) * g,
          b = y + j * g;
        c.moveTo(a + r, b);
        c.arc(a, b, r, 0, TAU);
      }
    paint(f);
    c.restore();
  }

  function speed(x: number, y: number, n: number, inner: number, outer: number, color: string, len = 1) {
    group(x, y, 1, 0, () => {
      for (let i = 0; i < n; i++)
        group(0, 0, 1, (TAU * i) / n + 0.03 * sin(i * 2), () => {
          const a = inner * (0.83 + 0.5 * random(i) + 0.06 * sin(T * 6 + i)),
            b = outer;
          d("M" + a + " 0 L" + b + " " + (-b * len) / n + " V" + (b * len) / n + "Z", color);
        });
    });
  }
  function blush(x: number, y: number) {
    oval(x, y, 13, 6, "#ffafa0");
    for (let j = -1; j < 2; j++) line("M" + (x + j * 6 + 1) + " " + (y - 3) + "l-3 6", "#f35e55", 1.8);
  }
  function face(emotion: "sad" | "happy" | "wow" | "smile", blink = false, look = 0) {
    d("M-89 5C-94 -54 -52 -89 0 -88C57 -90 94 -50 92 5C92 56 52 85 2 84C-49 85 -86 57 -89 5Z", white, ink, 6);
    d("M-83 -15C-82 49 -11 96 66 53C38 89 -39 92 -70 47Q-88 25 -83 -15Z", "#d4d5e5");
    if (props.mascot === "stickman-cap") {
      d("M-81 -38C-68 -119 59 -121 83 -47Q2 -56 -81 -38Z", red, ink, 5);
      d("M-5 -48Q78 -62 108 -44Q118 -33 87 -35L-5 -33Z", red, ink, 5);
    }
    group(look, 0, 1, 0, () => {
      const sad = emotion === "sad",
        wow = emotion === "wow",
        happy = emotion === "happy";
      for (const i of [-1, 1])
        group(
          i * 32,
          0,
          i,
          0,
          () => {
            if (blink || happy) line("M-12 3 Q0 -18 12 3", ink, 7);
            else if (sad) {
              line("M-13 3L12 0", ink, 6);
              line("M-13 -22Q-6 -14 13 -14", ink, 5);
            } else {
              oval(0, 0, wow ? 10 : 8, wow ? 18 : 14, ink);
              disc(-2, -6, 3.3, white);
              if (wow) line("M-12 -29Q-4 -39 10 -33", ink, 5);
            }
            blush(13, 22);
          },
          1,
        );
      if (props.mascot === "stickman-glasses") {
        for (const i of [-1, 1]) disc(32 * i, 0, 23, null, ink, 4);
        line("M-9 0Q0 -8 9 0", ink, 4);
      }
      if (sad) line("M-17 35Q-3 18 15 32", ink, 6);
      else if (wow) oval(2, 32, 11, 14, ink);
      else if (happy) {
        d("M-24 20Q-3 26 24 19Q21 50 0 49Q-21 51 -24 20Z", ink, ink, 4);
        d("M-15 38 Q0 29 16 38Q2 56 -15 38", "#ff7262");
      } else line("M-17 23Q-1 43 18 22", ink, 6);
    });
  }
  function scarf(t: number, dir = -1) {
    group(
      0,
      74,
      -dir,
      0,
      () => {
        const h = sin(t * 14) * 12;
        d(
          "M-30 8 Q-64 -10 -94 " +
            h +
            " T-163 " +
            (-6 - h) +
            " L-152 " +
            (13 - h) +
            " L-173 " +
            (25 - h) +
            " Q-140 " +
            (41 - h) +
            " -94 " +
            (26 + h) +
            " T-31 26Z",
          red,
          ink,
          5,
        );
        line("M-128 " + (9 - h * 0.65) + "l-7 21", paper, 6);
      },
      1,
    );
  }
  function collar() {
    d("M-44 70Q0 82 45 68Q56 81 48 98Q8 112 -44 99Q-54 83 -44 70Z", red, ink, 5);
    line("M-38 90Q-11 99 15 92", mix(red, ink, 0.35), 4);
    line("M23 79l14 -3", paper, 4);
  }
  function shirt() {
    d("M-31 81L30 80Q48 124 42 164Q3 177 -41 165Q-41 110 -31 81Z", white, ink, 6);
    d("M-29 102L-10 110L-20 160L-38 160Z", "#d4d5e5");
  }
  function shoe(x: number, y: number, angle: number) {
    group(x, y, 1, angle, () => {
      d("M-16 -16Q-24 -6 -19 10L31 10Q40 7 33 -5Q28 -12 9 -13L5 -22L-14 -22Z", red, ink, 5);
      rect(-21, 2, 57, 10, white, 5, ink, 4);
      line("M5 -13l-4 5M14 -11l-3 4", white, 3);
    });
  }
  function cloud(x: number, y: number, s: number) {
    group(x, y, s, 0, () => {
      d("M-87 6Q-84 -19 -58 -16C-50 -49 -21 -52 -4 -35C16 -80 73 -53 69 -16Q91 -22 100 3Q52 12 -87 6Z", "#fffced");
      rect(-112, 18, 67, 5, "#fffced", 3);
    });
  }
  function cactus(x: number, y: number, z: number) {
    group(x, y, z, 0, () => {
      d(
        "M-13 4V-51Q-45 -50 -45 -80V-105A9 9 0 0 1 -27 -105V-85Q-28 -73 -13 -75V-144A14 14 0 0 1 15 -144V-103Q35 -100 34 -120V-131A9 9 0 0 1 52 -131V-114Q52 -82 15 -81V4Z",
        "#2c9880",
        ink,
        4,
      );
      line("M-4 -143V-4M-36 -103V-83M43 -130V-114", "#9ad47c", 5);
      line("M10 -53l9 -6M-19 -123l10 6M9 -33l8 1", ink, 3);
    });
  }
  function desert(t: number) {
    rect(0, 0, 540, 960, grad(0, 0, 0, 660, "#1aa9ef", "#62d8ff", mix(paper, yellow, 0.12)));
    dots(0, 0, 540, 215, 9, 1.3, "#126bc434");
    disc(475, 318, 71, yellow);
    disc(475, 318, 81, null, "#fff3ad", 3);
    cloud(80 - 12 * t, 326, 0.93);
    cloud(511 - 16 * t, 359, 0.62);
    cloud(135 - 8 * t, 497, 0.5);
    cloud(533 - 8 * t, 509, 0.86);
    group(-12 * t, 0, 1, 0, () => {
      d(
        "M-5 580L43 560L79 453L87 433L157 433L161 452L173 454L194 565L245 590L315 576L345 538L361 532L372 492L415 492L438 566L457 579L487 554L506 448L553 448L581 530L645 559V746H-5Z",
        "#ff9164",
        "#aa5456",
        3,
      );
      d(
        "M157 434L161 452L173 454L194 565L245 590L153 587L134 540L138 501L132 496ZM415 494L438 566L457 579H391L391 547ZM552 449L581 530L645 559L546 555Z",
        "#d36252",
      );
      line("M87 459h38M79 474h26M367 517h31M505 469h21", "#ffd28c", 6);
    });
    d("M-5 584Q105 538 221 612T545 579V965H-5Z", "#ffb251", "#bd6044", 3);
    cactus(545 - t * 29, 677, 0.7);
    cactus(100 - t * 29, 674, 0.54);
    d("M-5 662Q153 599 277 648T545 628V966H-5Z", grad(0, 640, 0, 955, "#ffe39a", "#ffb84f", "#ff8a47"), ink, 4);
    d("M-5 680Q132 622 249 655Q115 636 -5 718Z", "#fff0bf");
    for (let i = 1; i < 42; i++) {
      const y = 660 + random(i) * 307,
        x = ((random(i + 33) * 620 + 3500 - t * (y - 585) * 1.15) % 620) - 40;
      oval(x, y, random(i + 66) * 12 + 2, 1 + random(i) * 2, i % 2 ? "#dc713f89" : "#fff3bb");
    }
    d("M-4 895Q148 824 301 903T555 881V970H-5Z", "#ef7b44", ink, 4);
    dots(0, 908, 540, 54, 9, 1.6, "#b44a3766");
    cactus(605 - t * 49, 982, 1.05);
    cactus(83 - t * 41, 994, 1.2);
  }

  function alarm(x: number, y: number, z: number, t: number, label: string, set?: { time: SpokenClock | null; spin: number; rush?: number }) {
    const rush = set?.rush ?? 0;
    group(x, y, z, 0.12 + 0.055 * sin(t * 4) + 0.05 * rush * sin(t * 37), () => {
      line("M-53 80l-16 28M54 80l17 28M-52 -73l-17 -37M52 -73l17 -37M0 -80v-36", ink, 12);
      rect(-17, -123, 34, 13, yellow, 6, ink, 5);
      for (const i of [-1, 1])
        group(i * 77, -87, 1, i * 0.69 + sin(t * 31) * (0.06 + 0.13 * rush), () => {
          d("M-40 0A40 33 0 0 1 40 0Z", red, ink, 6);
          line("M-25 -12Q-18 -24 -9 -22", white, 5);
          line("M-43 0h86", ink, 7);
        });
      disc(0, 7, 102, ink);
      disc(0, 0, 102, red, ink, 6);
      disc(0, 0, 86, white, ink, 5);
      for (let i = 0; i < 60; i++)
        group(0, 0, 1, (i * PI) / 30, () =>
          line(i % 5 ? "M0 -74v3" : "M0 -74v11", i % 5 ? "#aa8883" : ink, i % 5 ? 1.5 : 5),
        );
      if (set?.time) {
        // Settle on the time that was said, from two hours before it.
        const hour = set.time.hour + set.time.minute / 60 - 2 * (1 - set.spin);
        group(0, 0, 1, (TAU * hour) / 12, () => line("M0 7V-37", ink, 9));
        group(0, 0, 1, TAU * hour, () => line("M0 14V-59", red, 6));
      } else {
        const turn = set ? set.spin * 7 : 0;
        group(0, 0, 1, set ? turn / 12 * TAU - 0.9 : -0.9 + ease(ramp(0.5, 3)) * 1.57, () => line("M0 7V-37", ink, 9));
        group(0, 0, 1, set ? turn * TAU : TAU * t * 0.61, () => line("M0 14V-59", red, 5));
      }
      disc(0, 0, 9, yellow, ink, 4);

      if (label) {
        rect(-47, 25, 94, 31, yellow, 15, ink, 3);
        txt(label, 0, 40, 23, 84, foreground(yellow));
      }
    });
  }

  function hook() {
    // The planner often supplies a title, extracted metric and phrases from the same narration.
    // Keep their full sentence, including any conditions, in the headline.
    const narration = subtitle || items.filter((item) => item !== header).join(" ");
    const separateTitle = title && !header.includes(title) && !narration.includes(title);
    const clockText = separateTitle && title.length <= 13 && (header || narration) ? title : "";
    let first = header || (clockText || narration.includes(title) ? narration : title) || badge;
    let second = narration && narration !== first ? narration : "";
    if (first && second.includes(first)) {
      first = second;
      second = "";
    }
    const footer = separateTitle && !clockText && first === header && second ? title : "";
    if (!second && title && !clockText && !first.includes(title)) second = title;
    const question = first.match(/^(.+?[?？])\s*(\S.*)$/u);
    if (!second && question) [, first, second] = question;
    else if (!second && first.length > 36) [first, second] = divide(first);
    const callout =
      badge &&
      badge !== clockText &&
      badge !== footer &&
      (badge === "?" || (!first.includes(badge) && !second.includes(badge)))
        ? badge
        : /[?？]$/u.test(first) && first.length > 1
          ? "?"
          : "";
    const walk = ramp(0, 2.75),
      phase = walk * 8 * PI,
      run = 1 - smooth(ramp(2.23, 2.75)),
      x = 121 + 59 * walk,
      y = 503 - abs(sin(phase)) * 16 * run + 4 * sin(T * 5),
      wow = T > 1.9 && T < 3.32;
    desert(T);
    if (suppress) {
      c.save();
      c.translate(0, 80);
    }
    const clock = back(ramp(0.5, 1.4)),
      lift = sin(T * 4);
    alarm(393, 427 + lift * 11, clock * 0.92, T, clockText);
    for (let i = 0; i < 5; i++) {
      const a = (i * 0.2 + T * 1.7) % 1;
      fade((1 - a) * run, () => {
        disc(x - 58 - a * 132, 767 - a * 45, 7 + 13 * a, white, "#ac533a", 2);
      });
    }
    oval(x, 785, 116, 14, "#99372e66");
    group(x, y, 1.13, 0.08 * run, () => {
      for (const i of [-1, 1]) {
        const swing = sin(phase) * run * i,
          dx = 25 * i + 51 * swing,
          dy = 231 - abs(swing) * 19 - Math.max(0, cos(phase) * i) * 28 * run;
        line("M" + i * 16 + " 150 Q" + (dx * 0.63 + 20 * run) + " 188 " + dx + " " + dy, ink, 14);
        shoe(dx, dy, -0.19 * swing + 0.44 * run * Math.max(-swing, 0));
      }
      scarf(T);
      shirt();
      for (const i of [-1, 1]) {
        const pose = i === 1 ? ease(ramp(1.22, 1.7)) : 0;
        const xx = i * (60 + sin(phase) * run * 32 + 40 * pose),
          yy = 151 + 20 * cos(phase) * run * i - 91 * pose;
        line("M" + i * 29 + " 109 Q" + i * (71 - 14 * pose) + " " + (135 - 20 * pose) + " " + xx + " " + yy, ink, 13);
        disc(xx, yy, 14, white, ink, 5);
      }
      group(0, 0, 1, -0.1 * ease(ramp(1.65, 2.02)) + 0.04 * sin(phase), () =>
        face(wow ? "wow" : T > 3.32 ? "happy" : "smile", abs(T - 1.05) < 0.07, 17),
      );
      collar();
    });
    const q = back(ramp(1.8, 2.33)) * (1 - ease(ramp(3.05, 3.29)));

    if (callout)
      group(x - 4, 336 + 7 * sin(T * 5), q, -0.24, () => {
        txt(callout, 0, 0, 100, callout.length > 1 ? 168 : 80, yellow, 900, ink, 9, 5);
        line("M-46 -10l-19 -10M-42 -26l-8 -14M45 -7l12 -13", ink, 5);
      });
    const swap = second ? smooth(ramp(3.1, 3.5)) : 0;
    function headline(value: string, offset: number, answer: boolean) {
      if (!value || abs(offset) >= 540) return;
      const [a, b] = value.length > 7 ? divide(value, answer ? 0.54 : 0.6) : [value, ""];
      const y = suppress ? 184 : 153;
      group(270 + offset, y + 14 * (1 - back(ramp(0, 0.43))), suppress ? 0.71 : 1, -0.06, () => {
        if (!b) {
          txt(a, 0, 0, 104, 430, yellow, 900, ink, 12, 7);
          return;
        }
        txt(a, 0, answer ? -47 : -64, answer ? 70 : 80, answer ? 456 : 427, white, 900, ink, 12, 7);
        txt(b, 0, 52, answer ? 94 : 124, 397, yellow, 900, ink, 13, 8, "center", 98);
      });
    }
    headline(first, -605 * swap, false);
    headline(second, 605 * (1 - swap), true);
    if (!suppress) {
      star(36, 222, 15 + 4 * lift, white, ink, T * 0.3);
      star(503, 164, 18 - 4 * lift, yellow, ink, -0.2);
    }
    star(505, 560, 13 + 4 * lift, white, ink);
    if (suppress) c.restore();
    txt(footer, 270, 828, 39, 421, white, 900, ink, 7, 3);
  }

  function paperSheet(x: number, y: number, z: number, angle: number) {
    group(x, y, z, angle, () => {
      d("M-31 -43H16L32 -26V43H-31Z", white, ink, 4);
      d("M16 -42L16 -26H31Z", "#d5d0e4", ink, 3);
      line("M-19 -13H18M-19 -2H7M-19 10H19M-19 21H10", "#817389", 4);
    });
  }
  /** Pages lying on top of each other. The one being added drops onto the rest. */
  function pile(x: number, y: number, z: number, pages: number) {
    for (let i = 0; i < Math.ceil(pages); i++) {
      const land = sat(pages - i);
      group(x + (random(i + 3) - 0.5) * 24, y - i * 15 * z - 170 * (1 - land) * (1 - land), z, (random(i + 21) - 0.5) * 0.13 - 0.5 * (1 - land), () => fade(sat(land * 3), () => {
        d("M-70 -5L58 -9L72 5L-56 11Z", i % 4 === 2 ? "#e9e2f4" : white, ink, 4);
        line("M-56 11L-70 -5M-40 2L30 -1", "#81738999", 3);
      }));
    }
  }
  function laptop(x: number, y: number, angle: number, ok = false) {
    group(x, y, 1, angle, () => {
      d("M-80 -82Q-88 -82 -85 -68L-69 13H71L86 -69Q88 -82 79 -82Z", ok ? "#66d7ed" : "#9488b7", ink, 6);
      line("M-77 -70L-67 -11", white, 4);
      rect(-90, 9, 181, 14, white, 7, ink, 5);
      if (ok) {
        disc(0, -33, 25, red, ink, 4);
        d("M-6 -45L13 -33L-6 -21Z", white);
      } else line("M-20 -46L-36 -34L-20 -22M8 -54L-7 -15M23 -46L39 -34L23 -22", ink, 7);
    });
  }
  function desk(ok: boolean, t: number) {
    const bob = sin(t * (ok ? 5 : 9)) * 5;
    oval(0, 141, 109, 13, "#41163150");
    group(0, -30 + bob, 0.94, ok ? -0.13 + 0.05 * sin(t * 6) : 0.15 + 0.04 * cos(t * 7), () => {
      scarf(t, ok ? 1 : -1);
      shirt();
      face(ok ? "happy" : "sad", false, ok ? -6 : 0);
      collar();
      if (ok) {
        line("M-31 108Q-65 90 -86 28M30 108Q56 97 89 15", ink, 13);
        for (const i of [-1, 1]) {
          const y = 20 + i * 7 + sin(t * 8) * 7;
          disc(i * 88, y, 16, white, ink, 5);
        }
      } else {
        for (const i of [-1, 1]) {
          const y = 110 + sin(t * 17 + i * 2) * 8;
          line("M" + i * 33 + " 111Q" + i * 100 + " 132 " + i * 78 + " " + y, ink, 13);
          disc(i * 78, y, 15, white, ink, 5);
        }
        group(-56, -34 + 9 * sin(t * 5), 1, 0, () => d("M0 -17Q-22 13 -1 13Q16 12 0 -17Z", "#64e5fe", ink, 3));
      }
    });
    laptop(0, 119, ok ? -0.07 + 0.026 * sin(T * 6) : 0.04 + 0.013 * cos(T * 11), ok);
    if (ok) {
      star(-94, -105, 22 + sin(t * 7) * 6, white, ink);
      star(95, -75, 16 + 5 * sin(t * 6), white, ink, 0.25);
    } else {
      group(7, -143, 0.8, 0.12 * sin(t * 11), () =>
        line(
          "M-51 0 C-66 -17 -31 -24 1 -14S67 2 53 10S-48 21 -37 6S19 -32 31 -16S0 19 -25 13S-18 -18 18 -7S28 7 1 7S-20 -10 -8 -8",
          ink,
          5,
        ),
      );
    }
  }
  /** The object the words name, standing where the laptop stands in the sample. */
  function prop(kind: DoodleProp, t: number, held = false) {
    // Steam goes round a face that is behind the bowl, never across it.
    const steamX = (i: number, gap: number) => held ? [-88, 96, -108][i + 1] : i * gap;
    const beat = sin(t * 8);
    if (kind === "notebook") {
      group(-8, -28, 1, -0.05, () => {
        rect(-70, -62, 140, 124, "#d95b52", 9, ink, 6);
        rect(-63, -57, 126, 113, white, 5, ink, 4);
        const wrote = (t * 0.55) % 1.25;
        for (let i = 0; i < 5; i++) {
          line("M-48 " + (-30 + i * 19) + "H48", "#c9cbe2", 2);
          const k = sat(wrote * 5 - i);
          if (k <= 0) continue;
          let path = "M-47 " + (-34 + i * 19);
          for (let j = 1; j <= 15 * k; j++) path += "Q" + (-50 + j * 6) + " " + (-43 + i * 19 + (j % 3) * 3) + " " + (-47 + j * 6) + " " + (-34 + i * 19);
          line(path, "#4b4a74", 3.2);
        }
        for (let i = 0; i < 7; i++) {
          disc(-51 + i * 17, -57, 4, ink);
          line("M" + (-51 + i * 17) + " -55v-15", "#8e93a8", 4.5);
        }
        const row = Math.min(4, Math.floor(wrote * 5)), along = (wrote * 5) % 1;
        group(-44 + 90 * (wrote > 1 ? 1 : along), -36 + row * 19, 1, 1.05 - row * 0.13 + beat * 0.06, () => {
          d("M0 0L-7 -17L7 -17Z", "#ffd9a5", ink, 4);
          rect(-8, -78, 16, 62, yellow, 2, ink, 4.5);
          line("M0 -73V-20", "#c98e10", 2.5);
          rect(-8, -88, 16, 12, "#ff9a93", 4, ink, 4);
          disc(3, -39, 15, white, ink, 5);
        });
      });
    } else if (kind === "mic") {
      for (const i of [-1, 1])
        for (let j = 0; j < 3; j++) {
          const k = (t * 1.5 + j / 3) % 1;
          fade(1 - k, () => line("M" + i * (42 + k * 46) + " " + (-66 - k * 22) + "Q" + i * (60 + k * 54) + " -44 " + i * (42 + k * 46) + " " + (-22 + k * 22), ink, 5));
        }
      oval(0, 15, 52, 12, "#5b6278", ink, 6);
      line("M0 12V-12", ink, 14);
      line("M0 10V-12", "#9aa1b7", 5);
      line("M-37 -62V-45Q-37 -12 0 -12T37 -45V-62", ink, 11);
      group(0, 0, 1, 0.03 * beat, () => {
        rect(-27, -104, 54, 82, "#66d7ed", 27, ink, 6);
        d("M-27 -62H27V-49Q27 -22 0 -22T-27 -49Z", red, ink, 5);
        for (let i = 0; i < 4; i++) line("M" + (-17 + (i % 3 === 0 ? 4 : 0)) + " " + (-92 + i * 8) + "H" + (17 - (i % 3 === 0 ? 4 : 0)), "#23607a", 3);
        line("M-18 -84Q-17 -94 -8 -98", white, 5);
      });
    } else if (kind === "phone") {
      group(0, -38, 1, 0.09 + 0.03 * beat, () => {
        rect(-43, -66, 86, 132, ink, 17);
        rect(-36, -58, 72, 116, "#e8f8ff", 10);
        rect(-36, -58, 72, 22, "#66d7ed", [10, 10, 0, 0]);
        rect(-12, -54, 24, 6, ink, 3);
        for (let i = 0; i < 3; i++) {
          const k = back(sat(((t * 0.8) % 2.4) * 2 - i));
          group(i % 2 ? 12 : -10, -20 + i * 27, sat(k), 0, () => {
            rect(-20, -10, 40, 20, i % 2 ? yellow : white, 8, ink, 3.5);
            line("M-11 0h" + (i === 1 ? 15 : 21), ink, 3.5);
          });
        }
      });
    } else if (kind === "camera" && !isFirstLookText() && /(?:รูป|ภาพ(?!ยนตร์|เคลื่อน))/u.test(wordsOfCard()) && !/คลิป|วิดีโอ|วีดีโอ|video|หนัง|ภาพยนตร์|ไลฟ์/iu.test(wordsOfCard())) {
      // A photo is taken with a photo camera, a clip with a film camera.
      const flash = sat(1 - abs((t % 2.2) - 1.5) / 0.12);
      group(0, -30, 1, 0.03 * beat, () => {
        rect(-30, -66, 58, 24, "#9488b7", 7, ink, 6);
        rect(-76, -46, 152, 94, "#66d7ed", 14, ink, 6);
        rect(-76, -14, 152, 20, ink);
        rect(44, -36, 22, 13, flash > 0 ? white : yellow, 3, ink, 4);
        rect(-66, -57, 24, 12, red, 4, ink, 5);
        disc(0, 2, 36, white, ink, 6);
        disc(0, 2, 23, "#38385c", ink, 4);
        disc(-8, -7, 7, white);
        if (flash > 0) fade(flash, () => star(56, -32, 38 * flash, white, ink, 0.3));
      });
    } else if (kind === "camera") {
      group(0, -34, 1, 0.03 * beat, () => {
        rect(-74, -44, 112, 82, "#66d7ed", 13, ink, 6);
        d("M40 -20L78 -40V32L40 13Z", "#9488b7", ink, 6);
        disc(-19, -2, 29, white, ink, 5);
        disc(-19, -2, 18, "#38385c", ink, 4);
        disc(-25, -9, 6, white);
        rect(-58, -61, 40, 17, yellow, 5, ink, 5);
        if (sin(t * 7) > -0.3) disc(23, -29, 7, red, ink, 3);
      });
      line("M-18 6L-46 22M-18 6L12 22", ink, 7);
    } else if (kind === "laptop") {
      group(0, 0, 1, 0, () => {
        d("M-80 -82Q-88 -82 -85 -68L-69 13H71L86 -69Q88 -82 79 -82Z", "#66d7ed", ink, 6);
        d("M-72 -70L-61 1H63L74 -70Z", white, ink, 3);
        rect(-90, 9, 181, 14, white, 7, ink, 5);
        for (let i = 0; i < 4; i++) {
          const k = ease(sat((t * 0.9) % 2.6 - i * 0.25)), h = [18, 30, 24, 44][i] * k;
          if (h > 1) rect(-44 + i * 24, -11 - h, 15, h, [red, yellow, "#9488b7", "#59c98a"][i], 2, ink, 3.5);
        }
        line("M-52 -10H52", ink, 4);
      });
    } else if (kind === "cash") {
      for (let i = 3; i >= 0; i--) {
        group(-14, 2 - i * 14, 1, (i % 2 ? -1 : 1) * 0.045, () => {
          rect(-64, -17, 128, 34, i % 2 ? "#8fe0a5" : "#62c98a", 4, ink, 5);
          if (!i) return;
          line("M-52 9H52", "#327a58", 2.5);
        });
      }
      group(-14, -58, 1, -0.05, () => {
        rect(-66, -21, 132, 42, "#a4ecb6", 5, ink, 5.5);
        disc(0, 0, 14, white, "#327a58", 4);
        line("M-50 -10h13M37 10h13", "#327a58", 4);
      });
      group(63, -14 + 5 * beat, Math.max(0.2, abs(cos(t * 2.6))), 0, () => {
        disc(3, 3, 29, ink);
        disc(0, 0, 28, yellow, ink, 5);
        const sign = currencySign([title, subtitle, badge, props.leftText, props.rightText, ...items].filter(Boolean).join(" "));
        if (sign) txt(sign, 0, 1, 34, 40, "#8a5a00", 900);
        else star(0, 0, 13, "#8a5a00");
      }, 1);
    } else if (kind === "parcel") {
      d("M-66 -66H66V16H-66Z", "#e8a65c", ink, 6);
      d("M-66 -66L-49 -90H49L66 -66Z", "#f6c583", ink, 6);
      d("M-13 -90H13L16 -66V-34L8 -40L0 -34L-8 -40L-16 -34V-66Z", "#fff0c4", ink, 4);
      rect(22, -24, 33, 26, white, 3, ink, 4);
      line("M29 -15h19M29 -7h12", ink, 3);
      line("M-52 4h18M-52 -5h10", "#9c5b22", 4);
    } else if (kind === "bag") {
      line("M-24 -60C-24 -112 24 -112 24 -60", ink, 13);
      line("M-24 -60C-24 -112 24 -112 24 -60", yellow, 5);
      d("M-56 -66H56L66 17H-66Z", red, ink, 6);
      line("M-45 -53L-52 4", white, 5);
      disc(-24, -52, 4, ink);
      disc(24, -52, 4, ink);
      d("M0 -8C-28 -26 -16 -46 0 -33C16 -46 28 -26 0 -8Z", white, ink, 4);
    } else if (kind === "bowl") {
      for (let i = -1; i < 2; i++) {
        const y = -76 - ((t * 24 + i * 9 + 30) % 26);
        fade(0.75, () => line("M" + steamX(i, 24) + " " + y + "q-9 -9 0 -18t0 -18", white, 6));
      }
      d("M-66 -42Q-40 -66 -14 -53Q6 -74 28 -55Q54 -64 66 -42Z", "#ffe39a", ink, 5);
      disc(28, -50, 14, white, ink, 4);
      disc(28, -50, 6, "#ffa227");
      line("M34 -54L108 -92M44 -46L116 -78", ink, 9);
      line("M34 -54L108 -92M44 -46L116 -78", "#e8a65c", 4);
      d("M-76 -42H76Q68 16 26 18H-26Q-68 16 -76 -42Z", red, ink, 6);
      line("M-58 -24Q-50 -2 -34 5", white, 5);
      line("M-10 -24l10 10 10 -10 10 10 10 -10 10 10", white, 5);
    } else if (kind === "cup") {
      for (let i = -1; i < 2; i++) {
        const y = -70 - ((t * 24 + i * 9 + 30) % 26);
        fade(0.75, () => line("M" + steamX(i, 22) + " " + y + "q-9 -9 0 -18t0 -18", white, 6));
      }
      d("M48 -46C92 -50 88 6 42 0", null, ink, 15);
      d("M48 -46C92 -50 88 6 42 0", null, white, 5);
      d("M-54 -58H54L46 8Q44 18 32 18H-32Q-44 18 -46 8Z", white, ink, 6);
      oval(0, -58, 54, 12, "#7a4a2b", ink, 5);
      d("M0 0C-26 -16 -14 -36 0 -24C14 -36 26 -16 0 0Z", red);
    } else if (kind === "book") {
      d("M0 10C-26 -12 -62 -10 -86 4V-78C-60 -92 -26 -90 0 -70C26 -90 60 -92 86 -78V4C62 -10 26 -12 0 10Z", "#9488b7", ink, 6);
      d("M0 2C-24 -18 -56 -16 -77 -6V-74C-54 -84 -24 -82 0 -64C24 -82 54 -84 77 -74V-6C56 -16 24 -18 0 2Z", white, ink, 4);
      line("M0 -64V2", ink, 4);
      for (let i = 0; i < 4; i++) line("M-64 " + (-61 + i * 13) + "Q-36 " + (-69 + i * 13) + " -13 " + (-53 + i * 13) + "M64 " + (-61 + i * 13) + "Q36 " + (-69 + i * 13) + " 13 " + (-53 + i * 13), "#817389", 3.5);
    } else if (kind === "van") {
      group(0, 3 * abs(beat), 1, 0, () => {
        d("M-94 -2V-84Q-94 -92 -86 -92H34Q42 -92 46 -86L70 -48Q90 -44 92 -32V-2Z", white, ink, 6);
        d("M44 -46V-76L63 -46Z", "#c8f3ff", ink, 4);
        rect(-91, -22, 180, 9, red);
        line("M34 -89V-5", ink, 4);
        rect(78, -34, 13, 10, yellow, 4, ink, 3);
        d("M-52 -72H-8V-32H-52Z", "#e8a65c", ink, 4);
        d("M-35 -72H-25V-56L-30 -60L-35 -56Z", "#fff0c4", ink, 2.5);
        line("M44 -30h9", ink, 4);
      });
      for (const x of [-52, 54]) {
        disc(x, 0, 19, ink);
        disc(x, 0, 9, "#c9ccdb");
      }
    } else if (kind === "car") {
      group(0, 3 * abs(beat), 1, 0, () => {
        d("M-90 -2V-30Q-88 -40 -70 -42L-52 -74Q-46 -82 -34 -82H28Q38 -82 46 -74L66 -44Q88 -40 91 -28V-2Z", red, ink, 6);
        d("M-54 -44L-40 -68H-8V-44Z M4 -44V-68H28L48 -44Z", "#c8f3ff", ink, 4);
        rect(76, -32, 14, 11, yellow, 4, ink, 3);
        line("M-4 -26h13", ink, 5);
      });
      for (const x of [-50, 50]) {
        disc(x, 0, 19, ink);
        disc(x, 0, 9, "#c9ccdb");
      }
    } else if (kind === "house") {
      rect(33, -92, 17, 34, "#9488b7", 0, ink, 5);
      rect(-58, -48, 116, 66, white, 0, ink, 6);
      d("M-78 -44L0 -106L78 -44Z", red, ink, 6);
      rect(-12, -26, 27, 44, "#e8a65c", 2, ink, 5);
      rect(-46, -32, 23, 23, yellow, 2, ink, 4);
      rect(28, -32, 20, 23, yellow, 2, ink, 4);
      disc(8, -3, 2.6, ink);
    } else if (kind === "clock") alarm(0, -46, 0.62, t, "", { time: null, spin: t * 0.12 });
    else nature(kind, t);
  }
  const wordsOfCard = () => [title, subtitle, badge, props.leftText, props.rightText, ...items].filter(Boolean).join(" ");
  function nature(kind: DoodleProp, t: number) {
    const words = wordsOfCard(), turn = t * 0.25;
    const shine = (x: number, y: number, r: number, colors: string[]) => {
      for (let i = 0; i < 14; i++) group(x, y, 1, i * TAU / 14 + turn, () => {
        const far = "M0 -" + (r + 11) + "V-" + (r + (i % 2 ? 24 : 34) + 3 * sin(t * 4 + i));
        line(far, ink, 12);
        line(far, colors[i % colors.length], 6);
      });
      disc(x, y, r, yellow, ink, 6);
    };
    if (kind === "sun") {
      // "เจ็ดสี": the light carries all its colours.
      const many = /(?:เจ็ด|7|หลาย|ทุก)\s*สี|สี(?:รุ้ง|ต่างๆ)|สเปกตรัม/u.test(words);
      shine(0, -46, 44, many ? ["#ff5a52", "#ff9a3d", "#ffe04a", "#59c98a", "#66d7ed", "#4f7df0", "#a46be8"] : ["#ff9a3d", yellow]);
      line("M-24 -62Q-16 -76 -2 -77", white, 6);
    } else if (kind === "sky") {
      c.save();
      c.beginPath();
      c.roundRect(-92, -124, 184, 140, 26);
      c.clip();
      rect(-92, -124, 184, 140, grad(0, -124, 0, 16, "#1e90e8", "#7fdcff"));
      disc(58, -92, 21, yellow, ink, 5);
      for (let i = 0; i < 26; i++) disc(-90 + random(i) * 184 + 4 * sin(t * 2 + i), -120 + random(i + 40) * 128, 2.2 + 2 * random(i + 80), i % 3 ? "#ffffff99" : "#2f6fe0");
      cloud(-34 + 8 * sin(t * 0.7), -52, 0.5);
      cloud(48 - 8 * sin(t * 0.7), -14, 0.4);
      c.restore();
      c.beginPath();
      c.roundRect(-92, -124, 184, 140, 26);
      paint(null, ink, 6);
    } else if (kind === "sunset") {
      c.save();
      c.beginPath();
      c.roundRect(-92, -124, 184, 140, 26);
      c.clip();
      rect(-92, -124, 184, 140, grad(0, -124, 0, -20, "#e8475f", "#ff8a3d", "#ffc65c"));
      disc(0, -34 + 5 * sin(t * 0.8), 34, "#ffe04a", ink, 5);
      for (const [y, x] of [[-92, -40], [-78, 34], [-64, -58]]) line("M" + (x - 26 + 5 * sin(t + y)) + " " + y + "h52", "#ffd9b0", 7);
      rect(-92, -26, 184, 44, "#8a3b6b");
      line("M-92 -26H92", ink, 5);
      for (let i = 0; i < 4; i++) line("M" + (-24 + i * 5) + " " + (-16 + i * 9) + "h" + (48 - i * 10), "#ffc65c", 4);
      c.restore();
      c.beginPath();
      c.roundRect(-92, -124, 184, 140, 26);
      paint(null, ink, 6);
    } else if (kind === "eye") {
      const look = 9 * sin(t * 1.4), shut = t % 3.1 < 0.14;
      for (let i = -2; i <= 2; i++) group(0, -40, 1, i * 0.36, () => line("M0 -56v-20", ink, 7));
      if (shut) line("M-84 -46Q0 0 84 -46", ink, 8);
      else {
        d("M-88 -46Q0 -128 88 -46Q0 30 -88 -46Z", white, ink, 7);
        disc(look, -47, 31, /สีฟ้า|ท้องฟ้า/u.test(words) ? "#4fb7ff" : "#9a6a3c", ink, 5);
        disc(look, -47, 14, ink);
        disc(look - 8, -57, 6, white);
      }
    } else if (kind === "planet") {
      for (const [x, y, r] of [[-78, -108, 9], [80, -112, 12], [-84, 0, 11], [82, -6, 8]]) star(x, y, r + 2 * sin(t * 4 + x), yellow, ink, 0.2);
      disc(0, -48, 46, "#ff9a5c", ink, 6);
      line("M-36 -64Q0 -50 40 -68M-43 -42Q0 -26 43 -44M-30 -20Q0 -10 28 -20", "#d9603f", 6);
      group(0, -48, 1, -0.32, () => {
        for (const [color, width] of [[ink, 17], ["#ffe39a", 8]] as const) {
          c.beginPath();
          c.ellipse(0, 0, 82, 19, 0, -0.32, PI + 0.32);
          paint(null, color, width);
        }
      });
    } else if (kind === "moon") {
      for (const [x, y, r] of [[-82, -104, 11], [84, -96, 9], [-88, 4, 8], [78, 6, 12]]) star(x, y, r + 2 * sin(t * 4 + x), yellow, ink, 0.2);
      disc(0, -48, 62, "#f4efe0", ink, 6);
      c.save();
      c.beginPath();
      c.arc(0, -48, 59, 0, TAU);
      c.clip();
      disc(-24, -64, 74, "#fffbef");
      for (const [x, y, r] of [[-24, -72, 14], [22, -40, 18], [-18, -22, 9], [24, -84, 8], [-42, -44, 7]]) {
        disc(x, y, r, "#cfc7b4");
        disc(x + r * 0.16, y + r * 0.18, r * 0.8, "#ded7c5");
      }
      c.restore();
    } else if (kind === "hole") {
      const ring = (from: number, to: number) => {
        for (const [color, width, r] of [[ink, 30, 80], ["#ff7a3d", 21, 80], ["#ffe04a", 8, 76]] as const) {
          c.beginPath();
          c.ellipse(0, 0, r, 23, 0, from, to);
          paint(null, color, width);
        }
      };
      group(10, -38, 1, -0.2, () => {
        ring(PI, TAU);
        disc(0, 0, 47, "#12101f", ink, 5);
        disc(0, 0, 47, null, "#ffb35c", 3);
        ring(-0.02, PI + 0.02);
        for (let i = 0; i < 7; i++) {
          const a = i * TAU / 7 + t * 1.6;
          fade(sin(a) > -0.2 ? 1 : 0, () => disc(80 * cos(a), 23 * sin(a), 3.4, white));
        }
      });
      // Someone falling in: pulled long, or hanging still, when the words say so.
      const long = /ยืด|ถูกดึง|เป็นเส้น/u.test(words), still = /ค้าง|ช้าลง|หยุดนิ่ง/u.test(words), fall = still ? 0.35 : (t * 0.34) % 1;
      group(-78 + 52 * fall, -150 + 62 * fall, 0.86 - 0.42 * fall, -0.7 + (still ? 0 : 0.12 * sin(t * 6)), () => {
        const s = long ? 1.5 + 0.9 * fall : 1;
        for (const [color, width] of [[ink, 11], [white, 4]] as const) {
          line("M0 14V" + 44 * s + "M0 " + 44 * s + "L-11 " + (44 * s + 27 * s) + "M0 " + 44 * s + "L11 " + (44 * s + 27 * s) + "M0 24L-24 " + (still ? 26 : 6) + "M0 24L24 " + (still ? 26 : 6), color, width);
        }
        disc(0, 0, 17, white, ink, 5);
        disc(-6, -1, 2.6, ink); disc(6, -1, 2.6, ink);
        oval(0, 8, 3.4, 4.4, ink);
      });
    } else if (kind === "half") {
      // One coin, of which half is left.
      const gone = ease(sat(t / 0.7 - 0.5)), side = (from: number, to: number) => { c.beginPath(); c.arc(0, 0, 60, from, to); c.closePath(); };
      fade(1 - 0.65 * gone, () => group(14 + 12 * gone, -46 + 5 * gone, 1, 0.16 * gone, () => { side(-PI / 2, PI / 2); paint(white, ink, 6); }));
      group(-6 * gone, -46, 1, 0, () => {
        side(PI / 2, PI * 1.5);
        paint(yellow, ink, 6);
        c.beginPath();
        c.arc(0, 0, 45, PI * 0.62, PI * 1.38);
        paint(null, "#c98e10", 5);
      });
    } else {
      // A coin drops into the pig, again and again.
      const drop = (t * 0.7) % 1;
      if (drop < 0.62) disc(4, -150 + 74 * (drop / 0.62) ** 2, 15, yellow, ink, 5);
      for (const x of [-38, 34]) rect(x - 11, -8, 23, 26, "#f78fb0", 5, ink, 5);
      d("M58 -46C74 -56 84 -40 74 -34", null, ink, 5);
      oval(0, -42, 64, 45, "#ffa9c4", ink, 6);
      d("M-44 -76L-50 -100L-22 -84Z", "#f78fb0", ink, 5);
      oval(-60, -40, 14, 18, "#f78fb0", ink, 5);
      disc(-64, -40, 2.8, ink); disc(-56, -40, 2.8, ink);
      disc(-34, -54, 4.6, ink);
      line("M-10 -83H20", ink, 7);
      line("M-8 -26Q14 -12 38 -30", "#e2698f", 5);
    }
  }
  /** The mascot with the thing the words name, or gesturing on its own when they name none. */
  function mascot(kind: DoodleProp | null, mood: Mood, t: number) {
    const calm = mood === "calm", ok = mood === "happy", bob = calm ? sin(t * 3) * 3 : sin(t * (ok ? 5 : 9)) * 5;
    oval(0, 141, kind ? 109 : 92, 13, "#41163150");
    if (!kind)
      for (const i of [-1, 1]) {
        line("M" + i * 13 + " 86V124", ink, 13);
        shoe(i * 19 - 6, 129, 0);
      }
    group(0, (kind ? -30 : -46) + bob, 0.94, calm ? 0.03 * sin(t * 2) : ok ? -0.1 + 0.05 * sin(t * 6) : 0.12 + 0.04 * cos(t * 7), () => {
      scarf(t, ok ? 1 : -1);
      shirt();
      face(calm ? "smile" : ok ? "happy" : "sad", calm && t % 2.6 < 0.13, ok ? -6 : 0);
      collar();
      if (ok || !kind)
        for (const i of [-1, 1]) {
          const y = ok ? 16 + i * 7 + sin(t * 8) * 7 : calm ? 96 + i * 3 + sin(t * 3) * 3 : 62 + i * 3 + sin(t * 11) * 3;
          line("M" + i * 30 + " 108Q" + i * (ok ? 66 : 108) + " " + (ok ? 94 : 124) + " " + i * (ok ? 90 : 84) + " " + y, ink, 13);
          disc(i * (ok ? 90 : 84), y, 16, white, ink, 5);
        }
      else
        for (const i of [-1, 1]) {
          const y = 110 + sin(t * (calm ? 3 : 17) + i * 2) * (calm ? 2 : 6);
          line("M" + i * 33 + " 111Q" + i * 100 + " 132 " + i * 80 + " " + y, ink, 13);
          disc(i * 80, y, 15, white, ink, 5);
        }
      if (!ok && !calm) group(-56, -34 + 9 * sin(t * 5), 1, 0, () => d("M0 -17Q-22 13 -1 13Q16 12 0 -17Z", "#64e5fe", ink, 3));
    });
    // Tall things stand lower and aside, so the face stays whole.
    if (kind) group(kind === "phone" ? 26 : 0, 122, kind === "phone" || kind === "house" ? 0.88 : kind === "mic" ? 0.95 : kind === "clock" ? 0.84 : 1.08, 0, () => prop(kind, t, true));
    if (ok) {
      star(-98, -108, 22 + sin(t * 7) * 6, white, ink);
      star(100, -84, 16 + 5 * sin(t * 6), white, ink, 0.25);
    } else if (!calm)
      group(7, kind ? -146 : -160, 0.8, 0.12 * sin(t * 11), () =>
        line("M-51 0 C-66 -17 -31 -24 1 -14S67 2 53 10S-48 21 -37 6S19 -32 31 -16S0 19 -25 13S-18 -18 18 -7S28 7 1 7S-20 -10 -8 -8", ink, 5));
  }
  const typeWidth = (size: number) => (text: string) => {
    setFont(size, 900);
    return c.measureText(text).width;
  };
  type Amount = { from: number; to: number; said: number };
  /** The amounts of a phrase that starts at `at`, each with the second it is said. */
  function amountsOf(text: string, at: number, next: number): Amount[] {
    if (isFirstLookText()) return [];
    return [...text.matchAll(/[฿$]?\d+(?:[.,:]\d+)*(?:\s*ใน\s*\d+)?(?:\s?(?:%|ล้าน|แสน|หมื่น|พัน|บาท|คน|ครั้ง|นาที|ชั่วโมง|ชม\.?|วัน|เดือน|ปี|เท่า|กิโล))*/gu)]
      // A bus line or a room is a name, not an amount to wait for.
      .filter(({ index, 0: found }) => !(/^\d+$/u.test(found) && /(?:สาย|ห้อง|เบอร์|หมายเลข|เลขที่|ซอย|รุ่น)\s*$/u.test(text.slice(0, index))))
      .map(({ index, 0: found }) => ({ from: index, to: index + found.length, said: amountSaid(text, index, at, next) }))
      .filter(({ said }) => said > at);
  }
  /** A centred line whose amounts stand softly until they are said. `start` is its place in the phrase. */
  function amountLine(value: string, start: number, amounts: readonly Amount[], now: number, x: number, y: number, size: number, max: number,
    f: string, s: string | null | undefined, l: number, depth: number, height: number) {
    const waits = start < 0 ? [] : amounts.map(item => ({ ...item, from: Math.max(0, item.from - start), to: Math.min(value.length, item.to - start) }))
      .filter(item => item.from < item.to && now < item.said + 0.12);
    const wide = typeWidth(size), left = x - wide(value) / 2;
    if (!waits.length || wide(value) > max) return txt(value, x, y, size, max, f, 900, s, l, depth, "center", height);
    const piece = (from: number, to: number, soft = false) => {
      if (value.slice(from, to).trim()) txt(value.slice(from, to), left + wide(value.slice(0, from)), y, size, max, soft && s ? white : f, 900, soft ? undefined : s, l, soft ? 0 : depth, "left", height);
    };
    let done = 0;
    for (const { from, to, said } of waits) {
      const full = sat((now - said + 0.1) / 0.22);
      if (full < 1) fade(AMOUNT_SOFT, () => piece(from, to, true));
      if (full > 0) fade(full, () => piece(from, to));
      piece(done, from);
      done = to;
    }
    piece(done, value.length);
  }
  /** One side of a comparison: its time word on the page, the news on a ribbon. */
  function ribbonSet(text: string, h: number, w: number, max = 72, amounts: readonly Amount[] = []) {
    const lead = timeHead(text), head = lead.trim();
    const body = head ? text.slice(lead.length).trim() : text;
    // A long line needs the room more than its time word does.
    const headSize = head ? Math.min(66, h * (body.length > 20 ? 0.26 : 0.36)) : 0;
    const set = breakLines(body, typeWidth(max), { width: w - 66, height: h - headSize * 1.25 - 20, max, lines: 3, leading: 1.24 });
    const step = set.size * 1.24, band = set.lines.length * step + 18;
    const half = Math.min(w / 2, Math.max(...set.lines.map(typeWidth(set.size))) / 2 + 36);
    let from = text.length - body.length;
    const starts = set.lines.map(line => { const at = text.indexOf(line, from); if (at >= 0) from = at + line.length; return at; });
    return { head, headSize, w, lines: set.lines, starts, amounts, size: set.size, step, band, half, reach: Math.max(half, typeWidth(headSize)(head) / 2), total: headSize * 1.2 + band };
  }
  function ribbon(set: ReturnType<typeof ribbonSet>, x: number, y: number, tone: string, k: number, tilt: number, rays = 1, now = Infinity) {
    if (k <= 0) return;
    const { head, headSize, w, step, band, half, total } = set;
    group(x, y, k, tilt, () => {
      const top = -total / 2;
      if (head) txt(head, 0, top + headSize * 0.56, headSize, w * 0.8, foreground(paper), 900, undefined, 0, 0, "center", headSize);
      const cy = top + headSize * 1.2 + band / 2;
      const flag = (dx: number, dy: number, f: string, s?: string) =>
        d(`M${-half + dx} ${-band / 2 + 4 + cy + dy}L${half - 5 + dx} ${-band / 2 - 3 + cy + dy}L${half - 17 + dx} ${cy + dy}L${half + 6 + dx} ${band / 2 - 5 + cy + dy}L${-half + 8 + dx} ${band / 2 + 3 + cy + dy}L${-half + 17 + dx} ${cy + dy}Z`, f, s ?? null, 5);
      flag(5, 8, ink);
      flag(0, 0, tone, ink);
      const light = foreground(tone) === white || tone === red;
      set.lines.forEach((value, i) =>
        amountLine(value, set.starts[i], set.amounts, now, 0, cy + (i - (set.lines.length - 1) / 2) * step, set.size, 2 * half - 40, light ? white : ink, light ? ink : undefined, 6, 2, step));
      const edge = half + 15;
      fade(rays, () => line(`M${-edge} ${cy - 8}l-26 -9M${-edge} ${cy + 12}l-24 9M${edge} ${cy - 11}l24 -12M${edge + 2} ${cy + 8}l25 3`, foreground(paper), 5));
    });
  }
  function splitCard(left: string, right: string, heading: string) {
    const timed = motionClock(config, heading ? 3 : 2, durationMs);
    // "จ่ายไป 1.44 ล้าน ไม่ได้อะไรเลย": what came of it is added when it is said.
    const said = (text: string, from: number, to: number) => {
      if (!timed.spoken || isFirstLookText()) return text;
      const gap = [...text.matchAll(/(?<=[ก-๎])\s+(?=[ก-๎])/gu)].find(({ index }) => index > 9 && text.length - index > 6);
      return gap && now < from + (to - from) * gap.index / text.length - 0.15 ? text.slice(0, gap.index) : text;
    };
    const [leftAt, rightAt] = !timed.spoken ? [0, timed.total * 0.36] : heading ? timed.at.slice(1) : timed.at;
    const now = sat(p) * timed.total, turn = Math.max(0.5, rightAt);
    const open = smooth(sat((now - turn + 0.42) / 0.5));
    // The old way piles up until the new one is said, then it steps back.
    const moods = sideMoods(left, right), calm = moods.left === "calm", worse = moods.right === "sad";
    const work = smooth(sat(now / Math.max(0.6, turn - 0.4))), quiet = timed.spoken && !calm ? smooth(sat((now - turn + 0.05) / 0.5)) : 0;
    const past = timed.spoken && now > turn ? turn + (now - turn) * 0.4 : now;
    // Labels sit on the page above and below the picture. With the clip's own title or
    // captions on screen those strips are taken, so each label moves inside its panel.
    const bands = timed.spoken && !suppress && !heading;
    // Once both sides are read, the new way takes over most of the picture.
    const wins = turn + Math.max(0.95, (timed.total - turn) * 0.4);
    const win = bands && !calm && (!worse || isFirstLookText()) && timed.total - turn > 2 ? smooth(sat((now - wins) / 0.55)) : 0;
    const sep = 640 - 370 * open - 112 * win, cx = 270 - 138 * open - 66 * win;
    // The old label ends as a small tag in the corner over its own side.
    const leftAmounts = timed.spoken ? amountsOf(left, leftAt, rightAt) : [], rightAmounts = timed.spoken ? amountsOf(right, rightAt, timed.total) : [];
    const oldSet = bands ? ribbonSet(said(left, leftAt, turn), 196, 500, undefined, leftAmounts) : null;
    const tag = oldSet ? Math.min(1, 150 / oldSet.total, Math.max(0.56, 34 / oldSet.size)) : 1;
    const tagFoot = oldSet ? 46 + oldSet.total * tag : 0;
    const top = bands ? 230 + (tagFoot - 12 - 230) * open : heading ? 232 : suppress ? 268 : 96;
    const bottom = bands ? 866 - 216 * open : timed.spoken ? 866 : 728;
    const middle = bands ? 548 + ((top + bottom) / 2 + 14 - 548) * open : top + (bottom - top) * (suppress || heading ? 0.45 : 0.42);
    const leftProp = heldProp(left), rightProp = heldProp(right);
    const zoom = bands ? (1.34 + (leftProp ? 0.16 : 0.08) * work) * (1 - open) + open * (1 - 0.42 * win) : suppress || heading ? 1 - 0.08 * open : 1.18 - 0.2 * open;

    rect(0, 0, 540, 960, paper);
    dots(0, 0, 540, 960, 13, 1.55, "#ce967b65");
    const pane = `M-6 ${top + 40}L546 ${top - 8}V${bottom - 8}L-6 ${bottom + 40}Z`;
    c.save();
    if (typeof Path2D !== "undefined") c.clip(new Path2D(pane));
    rect(0, top - 10, 540, bottom + 60 - top, primary === "#ef4444" ? "#ff9182" : mix(red, white, 0.44));
    dots(0, top - 10, 540, bottom + 60 - top, 10, 2.4, red + "8a");
    if (!calm && (!leftProp || leftProp === "notebook" || leftProp === "laptop" || leftProp === "book")) {
      for (let i = 0; i < 8; i++) {
        const a = (random(i + 5) + now * 0.24) % 1;
        fade(0.62, () =>
          paperSheet(((random(i * 2 + 13) * (560 - 190 * open) + now * 10) % (560 - 190 * open)) - 28, bottom - a * (bottom - top + 60), 0.6 + random(i) * 0.4, (i % 2 ? 1 : -1) * (now + i)));
      }
      if (bands && !worse && leftProp) {
        const grown = 1.4 + 11 * work, z = 1.12 - 0.42 * open - 0.2 * win;
        pile(72 - 30 * open, bottom + 16, z, grown);
        pile(470, bottom - 14, z, Math.max(0.01, grown - 2.6));
      }
    }
    group(cx, middle, zoom, 0, () => mascot(leftProp, moods.left, past));
    // The old side stands in the shade of the new one.
    if (quiet) fade(0.2 * quiet, () => rect(0, top - 10, 540, bottom + 60 - top, "#3a0f2c"));
    if (open > 0) {
      const seam = `M${sep + 24} 40l-3 135 -45 274 29 -8 -33 147 33 -20 -55 400H640V40Z`;
      d(seam, yellow, ink, 8);
      c.save();
      if (typeof Path2D !== "undefined") c.clip(new Path2D(seam));
      const nx = 407 - 58 * win, hop = 34 * sin(PI * sat((now - wins - 0.2) / 0.42));
      if (!calm) speed(nx, middle, 30, 118, 560, mix(yellow, white, 0.5), 1.7);
      dots(100, bottom - 130, 460, 180, 10, 2.2, mix(yellow, red, 0.3) + "99");
      if (win && !worse) for (let i = 0; i < 4; i++)
        star(nx + [-140, 158, -112, 140][i], middle + [96, 104, -196, -208][i], [20, 25, 15, 19][i] * back(sat((now - wins - 0.24 - i * 0.05) / 0.32)) * (1 + 0.1 * sin(now * 5 + i)), white, ink, 0.2 * sin(now * 2 + i));
      group(nx + 150 * (1 - open), middle - 14 + 16 * win - (worse || calm ? 0 : hop), (1 + 0.36 * win) * 1.02 * back(sat((now - turn + 0.24) / 0.46)) * (bands ? 1 : zoom) / (bands ? 1.02 : 0.98), 0, () => mascot(rightProp, moods.right, now));
      c.restore();
      group(sep - 2, middle - 6, back(sat((now - turn - 0.1) / 0.34)) * (1 - 0.16 * win), -0.16, () => {
        disc(0, 3, 33, ink);
        disc(0, 0, 33, white, ink, 5);
        // Two things side by side: neither leads to the other.
        line(moods.turned ? "M-15 0H15M1 -13L15 0L1 13" : "M-16 0H16M-7 -10L-17 0L-7 10M7 -10L17 0L7 10", ink, moods.turned ? 7 : 6);
      });
    }
    if (!bands) {
      const y = bottom - (bottom - top) * 0.135;
      const inside = (text: string, x: number, w: number, after: boolean, k: number) => {
        if (k <= 0) return;
        let from = 0;
        const set = breakLines(text, typeWidth(54), { width: w, height: (bottom - top) * 0.29, max: 54, lines: 4, leading: 1.2 });
        group(x, y, 0.5 + 0.5 * k, -0.045, () => set.lines.forEach((value, i) => {
          const start = text.indexOf(value, from);
          if (start >= 0) from = start + value.length;
          amountLine(value, start, after ? rightAmounts : leftAmounts, now, 0, (i - (set.lines.length - 1) / 2) * set.size * 1.2, set.size, w, after ? ink : white, after ? white : ink, after ? 7 : 8, after ? 0 : 4, set.size * 1.16);
        }));
      };
      inside(said(left, leftAt, turn), 270 - 144 * open, 440 - 214 * open, false, back(sat((now - leftAt + 0.3) / 0.36)) * (1 - 0.24 * quiet));
      inside(said(right, rightAt, timed.total), 402 + 150 * (1 - open), 232, true, back(sat((now - turn) / 0.42)));
    }
    c.restore();
    line(pane, ink, 6);
    if (oldSet) {
      const enter = (at: number, length: number) => { const k = back(sat((now - at) / length)); return k > 0 ? 0.55 + 0.45 * k : 0; };
      const settled = smooth(open);
      ribbon(oldSet, 270 + (34 + (oldSet.reach + 6) * tag - 270) * settled, 136 + (tagFoot - oldSet.total * tag / 2 - 136) * settled, red,
        enter(leftAt - 0.3, 0.36) * (1 + (tag - 1) * settled), -0.05, 1 - settled, now);
      ribbon(ribbonSet(said(right, rightAt, timed.total), 214, 500, 94, rightAmounts), 270, 798, yellow, enter(turn, 0.42) * (1 + 0.05 * sin(PI * sat((now - wins - 0.2) / 0.42))), -0.05, 1, now);
    } else if (heading) {
      const set = breakLines(heading, typeWidth(76), { width: 470, height: 172, max: 76, lines: 2, leading: 1.2 });
      const after = suppress ? headingAfterMs(config.titleUntilMs, timed.total * 1000) : -300;
      if (after !== undefined) group(270, 134, back(sat((now - after / 1000) / 0.36)), -0.05, () => set.lines.forEach((value, i) =>
        txt(value, 0, (i - (set.lines.length - 1) / 2) * set.size * 1.2, set.size, 480, foreground(paper), 900, undefined, 0, 0, "center", set.size * 1.16)));
    }
  }

  /** The question is the only text. The mascot walks in, meets the thing it is about, and reacts. */
  function hookCard() {
    const texts = [title, ...items.filter(item => item !== title)].filter(Boolean);
    const story = texts.join(" ") || subtitle;
    if (!story) return hook();
    const timed = motionClock(config, texts.length || 1, durationMs);
    const total = timed.total, now = sat(p) * total;
    const { parts, pages } = hookPages(texts, story, timed.at, total);
    const ask = [...parts].reverse().find(part => asks(part.text));
    const last = parts[parts.length - 1];
    const wonder = Math.min(total - 1.5, Math.max(1.05, ask ? ask.at + 0.15 : total * 0.36));
    const low = doodleMood(story) === "sad";
    // A question about time or unfinished work does not rest: the clock runs away, the
    // pages heap up and the mascot loses its head.
    const work = /เสร็จ|ทัน(?!สมัย|ที|ต)|ค้าง|(?<!พนัก|โรง)งาน(?!แต่ง|เลี้ยง|บุญ|วัด)|เดดไลน์|เส้นตาย|เอกสาร/u.test(story);
    const pressed = low && (work || /เวลา|สาย|รีบ|นาฬิกา/u.test(story));
    // Asked late in a short clip, all of it happens sooner, so the end still fits.
    const brisk = pressed && work && total - wonder < 3;
    const settle = Math.min(total - 0.9, Math.max(wonder + (brisk ? 0.5 : 0.75), last.at + 0.5));
    const hurry = settle + Math.max(0, total - settle) * (brisk ? 0.2 : 0.28);
    // The closing beat: the last page lands on its head and it gives up. Then all is still.
    const spent = pressed && work && total - hurry > (brisk ? 1.35 : 1.6) ? total - (brisk ? 0.9 : 1.15) : Infinity;
    const slump = smooth(sat((now - spent) / 0.32));
    const panic = pressed ? smooth(sat((now - hurry) / 0.3)) * (1 - slump) : 0;
    const rushed = Math.min(total - 0.7, spent);
    const walk = sat(now / Math.min(2.3, wonder + 0.35)), phase = walk * 8 * PI;
    const run = 1 - smooth(sat((walk - 0.8) / 0.2));
    const x = 118 + (pressed ? 30 : 58) * walk, y = 520 - abs(sin(phase)) * 16 * run + 4 * sin(now * 5);
    const kind = doodleProp(story, true);
    const time = spokenClock(story);
    desert(now * 5 / Math.max(5, total));
    c.save();
    if (suppress) c.translate(0, 84);
    const show = back(sat((now - 0.35) / 0.6)), lift = sin(now * 4);
    // The clock hangs clear of the raised hands and of the pages that heap up below it.
    const clockX = pressed ? 416 : 398, clockY = pressed ? 438 : 452;
    if (kind === "clock" || time || !kind && pressed)
    {
      if (pressed && work) pile(424, 792, 1.02, 0.01 + 3 * sat((now - wonder) / Math.max(0.3, hurry - wonder)) + 5.98 * sat((now - hurry) / Math.max(0.4, rushed - hurry)));
      if (panic) fade(panic, () => { for (let i = 0; i < 14; i++) group(clockX, clockY, 0.86, i * TAU / 14 + 0.1, () => line("M0 -" + (142 + 7 * sin(now * 19 + i * 2)) + "v-" + (i % 2 ? 10 : 19), white, 6)); });
      const race = pressed ? 1.1 * sat((now - hurry) / Math.max(0.4, (spent < total ? spent : total - 0.3) - hurry)) ** 1.6 : 0;
      alarm(clockX, clockY + lift * (pressed ? 6 : 9), show * (pressed ? 0.9 : 0.98), now, "", { time, rush: panic, spin: time ? ease(sat((now - 0.6) / 1.6)) : smooth(sat(now / (total - 0.5))) + race });
    } else if (!kind)
      // Words that name no thing get the thought itself: a bulb, which stays dark over bad news.
      group(396, 452 + lift * 9, show * 1.9, 0.05 * sin(now * 3), () =>
        paintBoardStep(c, "light", now, low ? 0 : smooth(sat((now - (ask ? wonder + 0.3 : 0.7)) / 0.35)), lime));
    else
      group(396, 470 + lift * 9, show, 0.03 * sin(now * 3), () => {
        halo(0, -10, 150, "#fff7c4d9");
        for (let i = 0; i < 12; i++)
          group(0, -12, 1, (i * TAU) / 12 + now * 0.25, () => line("M0 -132v-" + (i % 2 ? 12 : 22), white, 6));
        group(0, 54, 1.34, 0, () => prop(kind, now));
      });
    for (let i = 0; i < 5; i++) {
      const a = (i * 0.2 + now * 1.7) % 1;
      fade((1 - a) * run, () => disc(x - 58 - a * 132, 784 - a * 45, 7 + 13 * a, white, "#ac533a", 2));
    }
    oval(x, 802, 116, 14, "#99372e66");
    const wow = now > wonder && now < settle, sad = now >= settle && low, glad = now >= settle && !low && !ask;
    group(x + 2.5 * panic * sin(now * 41), y + 26 * slump, 1.13, 0.08 * run, () => {
      for (const i of [-1, 1]) {
        const swing = sin(phase) * run * i, dx = (25 + 14 * slump) * i + 51 * swing,
          dy = 231 - 23 * slump - abs(swing) * 19 - Math.max(0, cos(phase) * i) * 28 * run;
        line("M" + i * 16 + " 150 Q" + (dx * 0.63 + 20 * run) + " 188 " + dx + " " + dy, ink, 14);
        shoe(dx, dy, -0.19 * swing + 0.44 * run * Math.max(-swing, 0));
      }
      scarf(now);
      shirt();
      const point = ease(sat((now - wonder + 0.3) / 0.45)), droop = ease(sat((now - settle) / 0.4));
      if (panic < 0.5) for (const i of [-1, 1]) {
        // Pointing at the object, then a hand to the cheek when the answer is a sorry one.
        const pose = i === 1 ? point * (1 - slump) : 0, worry = low ? droop * (1 - slump) : 0;
        const xx = i * (60 + sin(phase) * run * 32 + 40 * pose - 18 * worry), yy = 151 + 20 * cos(phase) * run * i - 91 * pose - (i === 1 ? -6 : 84) * worry;
        line("M" + i * 29 + " 109 Q" + i * (71 - 14 * pose + 22 * worry) + " " + (135 - 20 * pose) + " " + xx + " " + yy, ink, 13);
        disc(xx, yy, 14, white, ink, 5);
      }
      group(0, 0, 1, -0.1 * ease(sat((now - wonder) / 0.35)) + 0.04 * sin(phase) * run + (sad ? 0.05 * sin(now * 5) * (1 - slump) : 0) + 0.13 * slump, () => {
        face(panic > 0.5 ? "wow" : sad ? "sad" : glad ? "happy" : wow || now >= settle ? "wow" : "smile", abs(now - 0.8) < 0.07, 17);
        const page = sat((now - spent + 0.12) / 0.34);
        if (page > 0) paperSheet(12, -74 - 200 * (1 - page * page), 1.2, -1.2 - 0.9 * (1 - page));
        if (sad) group(-54, -30 + 8 * sin(now * 5) * (1 - slump), 1, 0, () => d("M0 -17Q-22 13 -1 13Q16 12 0 -17Z", "#64e5fe", ink, 3));
        if (panic) for (const i of [-1, 1]) {
          const drip = (now * 1.6 + (i + 1) * 0.25) % 1;
          group(i * (98 + 26 * drip), -58 + 60 * drip * drip, panic * (1 - drip * 0.4), -i * 0.5, () => d("M0 -17Q-22 13 -1 13Q16 12 0 -17Z", "#64e5fe", ink, 3));
        }
      });
      collar();
      if (panic >= 0.5) for (const i of [-1, 1]) {
        // Both hands on the head, over the face.
        const grip = back(sat((panic - 0.5) * 2)), hx = i * (70 + 8 * (1 - grip)), hy = -46 + 40 * (1 - grip) + 3 * sin(now * 23 + i);
        line("M" + i * 29 + " 109 Q" + i * 122 + " 74 " + hx + " " + hy, ink, 13);
        disc(hx, hy, 17, white, ink, 5);
      }
    });
    if (ask) {
      const turned = pages[pages.findIndex(page => page.includes(ask)) + 1]?.[0].at;
      const q = back(sat((now - wonder) / 0.42)) * (turned === undefined ? 1 : 1 - smooth(sat((now - turned) / 0.3)));
      group(x - 22, 352 + 6 * sin(now * 5), q * 1.06, -0.2 + 0.06 * sin(now * 3), () => {
        txt("?", 0, 0, 104, 80, yellow, 900, ink, 10, 6);
        line("M-48 -8l-20 -9M-43 -27l-10 -15M46 -9l14 -12", ink, 5);
      });
    }
    c.restore();
    pages.forEach((page, index) => {
      const next = pages[index + 1]?.[0].at;
      const enter = index ? smooth(sat((now - page[0].at + 0.25) / 0.34)) : 1, leave = next === undefined ? 0 : smooth(sat((now - next + 0.25) / 0.34));
      if (enter <= 0 || leave >= 1) return;
      const room = suppress ? 150 : 246, top = suppress ? 116 : 38;
      // The phrase that asks, or the last one said, is the loud line.
      const loud = Math.max(0, page.findIndex(part => part === ask)) || page.length - 1;
      const sets = page.map((part, i) => ({
        ...part,
        loud: i === loud,
        ...breakLines(part.text, typeWidth(118), { width: 452, height: room * (page.length === 1 ? 1 : (i === loud ? 1.06 : 0.94) / page.length), max: page.length > 1 && i !== loud ? 98 : 118, lines: page.length > 1 ? 2 : 3, leading: 1.16 }),
      }));
      const height = sets.reduce((sum, set) => sum + set.lines.length * set.size * 1.16, 0);
      let cy = top + (room - height) / 2;
      group(270 + 605 * (1 - enter) - 605 * leave, 0, 1, 0, () => sets.forEach((set, i) => {
        const k = i || set.at > 0.2 ? back(sat((now - set.at) / 0.36)) : back(sat((now + 0.16) / 0.4));
        const amounts = timed.spoken ? amountsOf(set.text, set.at, parts[parts.indexOf(page[i]) + 1]?.at ?? total) : [];
        let from = 0;
        set.lines.forEach((value, j) => {
          const start = set.text.indexOf(value, from);
          if (start >= 0) from = start + value.length;
          const step = set.size * 1.16, line1 = page.length === 1 && set.lines.length > 1 && j < set.lines.length - 1;
          // The opening phrase fills the page until the next one is said.
          const alone = i || !sets[1] ? 0 : 1 - smooth(sat((now - sets[1].at + 0.3) / 0.36));
          const grow = 1 + alone * (Math.min(1.7, room / (set.lines.length * step), 458 / Math.max(...set.lines.map(typeWidth(set.size)))) - 1);
          const home = cy + step / 2, free = top + room / 2 + (j - (set.lines.length - 1) / 2) * step * grow;
          if (k > 0) group(0, home + (free - home) * alone + 16 * (1 - k), (0.7 + 0.3 * k) * grow, -0.045, () =>
            amountLine(value, start, amounts, now, 0, 0, set.size, 470, set.loud && !line1 ? yellow : white, ink, 13, 7, step * 1.02));
          cy += step;
        });
      }));
    });
    if (!suppress) {
      star(30, 268, 15 + 4 * lift, white, ink, now * 0.3);
      star(512, 296, 17 - 4 * lift, yellow, ink, -0.2);
    }
    star(505, 640, 13 + 4 * lift, white, ink);
  }

  function split() {
    const rawLeft = props.leftText?.trim() || "",
      rawRight = props.rightText?.trim() || "";
    const plain = items.filter((v) => !v.includes("→"));
    let left = rawLeft || (!rawRight ? plain[0] : "") || "";
    let right = rawRight || (!rawLeft ? plain[1] : "") || "";
    // In a script with a heading followed by explicit comparisons, the planner's
    // two short labels may instead be the heading and a truncated first pair.
    const firstPair = items[0] === title ? items[1] : items[0];
    const pair = firstPair?.match(/^([^→]+)→([^→]+)$/u);
    const usePair =
      scripted &&
      pair &&
      (!left || left === title || firstPair.startsWith(left)) &&
      (!right || firstPair.includes(right));
    if (usePair) {
      left = pair[1].trim();
      right = pair[2].trim();
    }
    const labels = [left, right].filter(Boolean);
    const heading =
      (title && !labels.includes(title) && !(usePair && firstPair.startsWith(title)) ? title : "") ||
      (!labels.length && !items.length ? subtitle : "");
    const kicker = header && ![heading, ...labels].includes(header) ? header : "";
    // Put connectors and qualifiers back around the planner's abbreviated comparison labels.
    // Each displayed part is a contiguous slice of the original narration.
    const leftEnd = subtitle.indexOf(left) + left.length;
    const rightStart = subtitle.indexOf(right, leftEnd);
    if (scripted && !usePair && !heading && left && right && subtitle.includes(left) && rightStart >= leftEnd) {
      left = subtitle.slice(0, leftEnd).trim();
      right = subtitle.slice(leftEnd, rightStart + right.length).trim();
    }
    const rows = items.filter(
      (v) =>
        !(usePair && v === firstPair) &&
        ![left, right, heading, kicker].some((label) => v === label || (scripted && label.includes(v))),
    );
    if (!scripted && subtitle && ![...rows, ...labels, heading, kicker].includes(subtitle)) rows.push(subtitle);
    if (scripted && left && right && left !== right && !rows.length && !kicker) return splitCard(left, right, heading);
    const open = smooth(ramp(0.95, 1.65)),
      sep = 607 - 337 * open,
      dx = 270 - 138 * open;
    rect(0, 0, 540, 960, paper);
    dots(0, 0, 540, 960, 13, 1.55, "#ce967b65");
    const paperInk = foreground(paper);
    const unheaded = !heading && !kicker;
    const bookends = !suppress && unheaded && !rows.length && !!left && !!right && left !== right;
    const largeLabels = !rows.length && !bookends;
    const shift = suppress && !unheaded ? 96 : 0;
    c.save();
    c.translate(0, shift);
    const labelsAbove = unheaded && !suppress && !bookends;
    const paneTop = labelsAbove ? 90 : 224;
    const paneBottom = largeLabels ? 845 - shift : 710;
    const pane = `M-6 ${paneTop + 49}L546 ${paneTop}V${paneBottom}L-6 ${paneBottom + 49}Z`;
    c.save();
    if (typeof Path2D !== "undefined") c.clip(new Path2D(pane));
    rect(0, paneTop, 540, paneBottom + 55 - paneTop, primary === "#ef4444" ? "#ff9182" : mix(red, white, 0.44));
    dots(0, paneTop, 540, paneBottom + 55 - paneTop, 10, 2.4, red + "8a");
    for (let i = 0; i < 7; i++) {
      const a = (random(i + 5) + T * 0.28) % 1;
      fade(0.59, () =>
        paperSheet(
          ((random(i * 2 + 13) * 345 + T * 10) % 345) - 28,
          570 - a * 390,
          0.52 + random(i) * 0.39,
          (i % 2 ? 1 : -1) * (T + i),
        ),
      );
    }
    group(dx, 469, 1.21 - 0.25 * open, 0, () => desk(false, T));
    const seam = `M${sep + 24} 69l-3 106 -45 274 29 -8 -33 147 33 -20 -55 355H620V69Z`;
    d(seam, yellow, ink, 8);
    c.save();
    if (typeof Path2D !== "undefined") c.clip(new Path2D(seam));
    speed(407, 461, 30, 118, 440, mix(yellow, white, 0.5), 1.7);
    dots(255, 598, 310, paneBottom - 548, 10, 2.2, mix(yellow, red, 0.3) + "99");
    group(407 + 128 * (1 - open), 447, 0.97 * back(ramp(1.22, 1.8)), 0, () => desk(true, T));
    c.restore();
    const a = ease(ramp(1.8, 2.1));
    group(sep, 465, a, -0.16, () => {
      disc(0, 3, 33, ink);
      disc(0, 0, 33, white, ink, 5);
      line("M-15 0H15M1 -13L15 0L1 13", ink, 7);
    });
    c.restore();
    line(pane, ink, 6);

    const topText = bookends ? left : heading;
    group(270, kicker ? 123 : 97, suppress ? 0.83 : 1, -0.07, () => {
      txt(kicker, 0, heading ? -63 : 0, heading ? 29 : 48, 360, paperInk, 700);
      if (!topText) return;
      const [a, b] = divide(topText, 0.63);
      txt(a, 0, b ? -4 : 18, kicker ? 68 : 80, 433, paperInk, 900, undefined, 0, 0, "center", kicker ? 58 : 72);
      if (!b) return;
      d("M-146 44L142 39L132 64L150 108L-131 112L-128 88Z", red, ink, 4);
      txt(b, 0, 75, 55, 263, white, 900, ink, 5, 2, "center", 52);
      line("M-180 70l-42 -5M-177 86l-23 9M176 65l27 -14M180 81l42 -1", paperInk, 5);
    });
    function label(text: string, after: boolean) {
      setFont(39, 900);
      const [a, b] = c.measureText(text).width > 230 ? divide(text) : [text, ""];
      const fill = after ? ink : white,
        edge = after ? white : ink;
      txt(a, 0, b ? -20 : 0, b ? 37 : 39, 218, fill, 900, edge, after ? 6 : 8, after ? 0 : 4, "center", 36);
      txt(b, 0, 23, 39, 210, fill, 900, edge, after ? 6 : 8, after ? 0 : 4, "center", 36);
    }
    if (bookends) {
      group(270, 840, back(ramp(1.32, 1.8)), -0.06, () => {
        d("M-226 -35L213 -44L204 -12L227 35L-216 43L-205 8Z", yellow, ink, 5);
        txt(right, 0, 0, 58, 398, foreground(yellow), 900, undefined, 0, 0, "center", 61);
      });
    } else {
      const lift = largeLabels ? (paneBottom - 710) * 0.59 : 0;
      group(dx, labelsAbove ? 210 : 678 - 17 * open + lift, 1.12 - 0.12 * open, -0.05, () => label(left, false));
      if (right !== left)
        group(404 + 128 * (1 - open), labelsAbove ? 191 : 644 + lift, back(ramp(1.36, 1.82)), -0.055, () =>
          label(right, true),
        );
    }
    c.restore();
    const room = 170 - shift,
      pitch = Math.min(70, room / Math.max(1, rows.length));
    rows.forEach((row, i) => {
      const arrow = row.indexOf("→");
      const y = 760 + shift + room / 2 + (i - (rows.length - 1) / 2) * pitch;
      const size = Math.min(29, pitch * 0.62);
      const start = 1.66 + (i * 1.8) / rows.length,
        k = ease(ramp(start, start + 0.46));
      if (arrow < 1 || arrow === row.length - 1) {
        txt(row, 270, y, size, 458, paperInk, 700);
        return;
      }
      const a = row.slice(0, arrow).trim(),
        b = row.slice(arrow + 1).trim();
      group(dx, y, 1, -0.025, () => txt(a, 0, 0, size, 220, paperInk, 700));
      group(270, y, k, 0, () => line("M-15 0H15M5 -10L15 0L5 10", red, Math.min(6, pitch / 5)));
      group(405, y, k, -0.025, () => {
        rect(-110, -size * 0.66, 220, size * 1.4, yellow, 2);
        txt(b, 0, 0, size, 215, foreground(yellow), 800);
      });
    });
  }

  function glow(color: string, radius: number, fn: () => void) {
    c.save();
    const transform = c.getTransform?.();
    c.shadowBlur = radius * (transform ? Math.hypot(transform.a, transform.b) : 1);
    c.shadowColor = color;
    fn();
    c.restore();
  }
  function check(x: number, y: number, r: number, v: number, f: string, l: number) {
    group(x, y, r / 20, 0, () => {
      const a = sat(v * 3),
        b = sat((v - 1 / 3) * 1.5);
      line("M-11 0l" + 8 * a + " " + 8 * a + " l" + 15 * b + " " + -17 * b, f, l);
    });
  }
  function bot(t: number, doneAt = 3.29) {
    const shine = sin(t * 3.5),
      done = smooth(ramp(doneAt, doneAt + 0.39)),
      cool = ice,
      dark = "#081329";
    group(270, 749 + 20 * (1 - back(ramp(0, 0.77))), 0.94, 0, () => {
      const enamel = grad(0, -102, 43, 70, "#c2f3ff", "#fff", "#aac1dc", "#6880a5", "#384963");
      const shell = grad(-96, -35, 79, 92, "#f2fffd", "#cddef0", "#7281a3", "#94ffe3");
      rect(-90, 26, 180, 135, shell, 62, dark, 6);
      rect(-54, 43, 108, 56, "#0a1020", 22, "#aaf9ff", 2);
      for (let i = 0; i < 8; i++) rect(-36 + 9.5 * i, 76, 5, 10, i < 5 + shine * 3 ? lime : "#37425c", 2);
      group(0, -17 + shine * 6 - 9 * done, 1, 0.07 * sin(4 * t) - 0.13 * done, () => {
        line("M-115 0C-143 -166 143 -166 115 4", dark, 22);
        line("M-115 0C-143 -166 143 -166 115 4", grad(-120, 0, 120, 0, "#6186ac", cool, lime), 12);
        line("M-110 -67C-62 -150 65 -149 110 -67", white, 2);
        rect(-116, -101, 232, 178, enamel, 79, dark, 6);
        line("M-106 13Q-121 -89 -27 -96", "#e1ffff", 5);
        for (const i of [-1, 1])
          group(
            115 * i,
            0,
            i,
            -0.02,
            () => {
              rect(-12, -34, 39, 74, "#142846", 17, dark, 6);
              rect(-3, -29, 27, 63, grad(0, -29, 22, 32, "#c6e8ff", "#80afcb", "#32668b"), 12);
              rect(11, -17, 11, 41, "#16334c", 6);
              glow(lime, 9, () => rect(12, -12, 6, 30, lime, 3));
            },
            1,
          );
        rect(-103, -64, 206, 125, "#475676", 55, "#edffff", 3);
        rect(-100, -62, 200, 118, grad(-61, -57, 28, 54, "#23517a", "#091934", "#060b19", "#0b2340"), 54, "#040b18", 5);
        line("M-85 -24Q-76 -48 -51 -49L-21 -49", "#6394b7", 3);
        const blink = abs(t - 1.53) < 0.07 || abs(t - 3.27) < 0.07;
        group(6 * sin(t * 2.3), 4 - done * 4, 1, 0, () => {
          for (const i of [-1, 1]) {
            halo(39 * i, -6, 38, "#aeff422e");
            glow(lime, 11, () => {
              if (done > 0.6) line("M" + (i * 38 - 13) + " -5q13 -24 26 0", lime, 10);
              else rect(i * 38 - 9, blink ? -6 : -26, 18, blink ? 6 : 38, grad(0, -22, 0, 14, "#f0ffc6", lime), 9);
            });
            for (let j = 0; j < 3; j++) line("M" + (i * 59 + j * 6 - 6) + " 13l-3 5", "#43ccf8", 3);
          }
          glow(lime, 8, () => line("M-14 15Q0 32 14 15", lime, 5));
        });
      });
      d("M-199 107H199L239 169H-239Z", "#080e1e", cool, 2);
      rect(-238, 169, 477, 9, "#32465d", 4, "#7193ab", 2);
      for (let row = 0; row < 4; row++)
        for (let j = -9; j <= 9; j++) {
          const x = j * (19 + row * 1.4),
            y = 113 + row * 13,
            active = abs(j - sin(T * 6 + row) * 6) < 1.5;
          rect(x - 9, y, 17 + row, 9, active ? lime : "#24334d", 2, active ? lime : "#6c8ba2", 1);
        }
      for (const i of [-1, 1])
        group(
          i * 94,
          108 + 6 * sin(t * 19 + i * 2),
          i,
          0.17 * i,
          () => {
            rect(-36, -30, 82, 49, enamel, 24, dark, 5);
            for (let j = -1; j < 3; j++) {
              const y = (j % 2) * 5 + 4 * cos(t * 25 + j);
              rect(j * 17 - 10, y, 19, 27, shell, 9, dark, 3);
            }
          },
          1,
        );
      line("M-94 173H94", lime, 3);
    });
  }
  function floatIcon(x: number, y: number, z: number, angle: number, kind: number) {
    const aqua = ice,
      col = kind === 1 ? lime : aqua;
    group(x, y, z, angle, () => {
      halo(0, 0, 86, col + "47");
      for (let j = 9; j >= 0; j -= 3) {
        if (kind === 1) {
          group(j * 0.67, j, 1, 0, () =>
            d(
              "M-28 -33Q-28 -47 -13 -39L40 -7Q51 0 40 8L-13 40Q-28 46 -28 34Z",
              j ? "#506f18" : grad(-30, -40, 15, 30, "#f6ffc5", lime, "#60be12"),
              j ? "#8ec31a" : "#efffc7",
              2,
            ),
          );
        } else if (kind === 0) {
          rect(
            -37 + j,
            -29 + j,
            74,
            58,
            j ? "#173652" : grad(0, -29, 0, 30, "#bdfbff", "#54c3ff", "#267df0"),
            10,
            j ? "#397ab9" : "#f2ffff",
            2,
          );
        } else
          disc(
            j,
            j,
            33,
            j ? "#12648a" : grad(0, -33, 0, 33, "#eeffff", "#5fe2ff", "#1f9ff4"),
            j ? "#59acd8" : white,
            2,
          );
      }
      if (kind === 0) {
        disc(16, -12, 6, white);
        d("M-30 20L-10 -9L4 8L14 1L30 20Z", "#0a2a54");
      }
      if (kind === 1) d("M-12 -18L17 0L-12 18Z", "#284510", "#d7ff7d", 2);
      if (kind === 2) check(0, 0, 26, 1, "#0b2741", 6);
    });
  }

  /** The step being said, as a thing in a bubble next to the robot. It switches on with its tick. */
  function stepBubble(rows: string[], tickAt: (i: number) => number, t: number) {
    const since = (i: number) => (i ? tickAt(i) - 0.24 : 0);
    let i = 0;
    while (i < rows.length - 1 && t >= since(i + 1)) i++;
    const kind = boardStepArt(rows[i]),
      on = smooth(ramp(tickAt(i) - 0.05, tickAt(i) + 0.22)),
      hit = sin(PI * ramp(tickAt(i), tickAt(i) + 0.4));
    group(430, 672 + 5 * sin(t * 2.6), (0.7 + 0.3 * back(ramp(0, 0.4))) * (1 + 0.05 * hit), 0, () => {
      halo(0, 0, 158, (on > 0.5 ? lime : ice) + "55");
      d("M-84 26L-128 66L-52 70Z", "#e9f9ff", lime, 5);
      disc(0, 0, 91, grad(0, -91, 0, 91, "#ffffff", "#dff4fb", "#a9dcec"), lime, 6);
      d("M-78 30L-116 62L-54 62Z", "#c9ebf5");
      group(0, 0, back(ramp(since(i), since(i) + 0.32)), 0.05 * sin(t * 3), () => {
        if (kind === "light" || kind === "sound" || kind === "record") group(0, 0, kind === "record" ? 0.98 : 1.14, 0, () => paintBoardStep(c, kind, t, on, lime));
        else if (kind) group(0, 54, 0.74, 0, () => prop(kind, t));
        else {
          // A step that names no thing keeps to the list itself.
          rect(-40, -52, 80, 106, white, 12, "#0b1a33", 5.5);
          rect(-19, -62, 38, 19, ice, 8, "#0b1a33", 5);
          for (let row = 0; row < 3; row++) line("M-24 " + (-24 + row * 27) + "h48", "#9db4c8", 7);
          check(0, 2, 34, on, "#0b1a33", 9);
        }
      });
      if (on > 0) group(66, 58, back(on), 0, () => {
        disc(0, 0, 27, lime, "#0b1a33", 5);
        check(0, 0, 23, on, "#0b1a33", 6);
      });
    });
  }

  function board() {
    const t = T;
    // A numbered list can include an authored introduction in its first item.
    // Keep every actual step, including an unnumbered first step, on the spine.
    const introLine =
      items.length > 1 &&
      !/^\d+[.)]\s/u.test(items[0]) &&
      (!title || title === items[0]) &&
      (/^0?1[.)]\s/u.test(items[1]) || /^[0-9๐-๙]+\s*(?:ขั้นตอน|วิธี|ข้อ|steps?\b)/iu.test(items[0]));
    const steps = introLine ? items.slice(1) : items;
    const { revealAtMs = [], stepOffset = 0, rowMarks } = config.props ?? {};
    const markAt = (i: number) => rowMarks?.length === steps.length ? rowMarks[i] : String(i + 1 + stepOffset);
    const rows = [...new Set(steps.map((v, i) => withoutOwnMark(v, markAt(i))))];
    const heading = introLine ? items[0] : title && !rows.includes(title) ? title : "";
    if (!rows.length && subtitle && subtitle !== heading) rows.push(subtitle);
    // Each step is ticked when it is said. The ticks stay evenly spaced without those times.
    // A row that is no point of the announced list has no number, and nothing to tick off.
    const markOf = (i: number) => rowMarks?.length === rows.length ? rowMarks[i] : String(i + 1 + stepOffset);
    const lengthMs = durationMs || 5000;
    const spoken = revealAtMs.slice(-rows.length);
    const timed = rows.length === items.length - (introLine ? 1 : 0) && revealAtMs.length === rows.length + (heading ? 1 : 0);
    // The finished list stays up for a full second.
    const last5 = 5 - (1400 / lengthMs) * 5;
    const shown = timed && rows.some(boardStepArt);
    const tickAt = (i: number) => timed ? Math.min(last5, (spoken[i] / lengthMs) * 5) : 0.55 + (2.36 * i) / Math.max(1, rows.length - 1);
    const strip = header && ![heading, ...rows].includes(header) ? header : "";
    const base = background === "#0f172a" ? background : mix(background, "#060a15", 0.55);
    rect(
      0,
      0,
      540,
      960,
      grad(0, 0, 100, 910, mix(base, "#020616", 0.45), base, mix(base, ice, 0.06), mix(base, "#010309", 0.6)),
    );
    halo(46, 55, 320, "#367efe37");
    halo(495, 140, 282, lime + "32");
    halo(254, 757, 335, ice + "35");
    for (let i = 0; i < 16; i++) rect(20 + i * 36, 0, 1, 960, "#689cca1b");
    for (let j = 0; j < 26; j++) rect(0, j * 36 + t * 6, 540, 1, "#689cca1b");
    for (let i = -11; i < 12; i++) line("M270 699L" + (270 + 95 * i) + " 960", "#29ccff33", 1.3);
    for (let i = 0; i < 10; i++) rect(0, 710 + pow(1.405, i + (t % 1)) * 12, 540, 1, "#48a8fd42");
    for (let i = 0; i < 34; i++) {
      const x = random(i) * 540,
        y = 960 - ((t * 58 + random(100 + i) * 400) % 406);
      rect(x, y, 2, i % 3 ? 4 : 12, i % 2 ? "#b4f832a6" : "#41befac1");
    }

    if (!suppress) {
      if (strip) {
        d("M31 41H183L168 74H31Z", lime);
        txt(strip, 101, 57, 19, 135, ink, 800);
        for (let i = 0; i < 3; i++) {
          const x = 195 + i * 19;
          d("M" + x + " 41h10l-15 33h-10Z", lime);
        }
      }
      if (!strip) {
        for (let i = 0; i < 3; i++) line("M" + (44 + i * 16) + " 47l10 10 -10 10", lime, 5);
        line("M99 57H134", ice, 2);
      }
      const count = strip ? 24 : 36;
      for (let i = 0; i < count; i++)
        rect(509 - count * 10 + i * 10, 48, 6, 18, i / count < t / (timed ? Math.max(1, tickAt(rows.length - 1) + 0.35) : 4.1) ? lime : "#445471", 1);
    }
    const sc = 1 + 0.04 * (1 - ease(ramp(0, 0.45)));
    if (heading)
      group(270, suppress ? 238 : 174, sc * (suppress ? 0.82 : 1), 0, () => {
        const broken = breakLines(heading, typeWidth(66), { width: 440, height: 160, max: 66, lines: 2, leading: 1.2 }).lines;
        // The heading stands in two colours, one line each, when both halves are words of their own.
        const halves = broken.length > 1 ? broken : divide(heading);
        const [a, b = ""] = halves.every((half) => baseGraphemeCount(half) > 3) ? halves : broken;
        glow(lime + "33", 16, () => txt(a, 0, b ? -28 : 0, 71, 425, lime, 900, undefined, 0, 0, "center", 66));
        txt(b, 0, 46, 59, 464, white, 800, undefined, 0, 0, "center", 60);
      });
    if (rows.length) {
      const top = heading ? (suppress ? 322 : 274) : suppress ? 221 : 105;
      const bottom = heading && suppress ? 584 : 553;
      const step = (bottom - top - 24) / rows.length;
      const first = top + 12 + step / 2,
        last = bottom - 12 - step / 2;
      const framePath = `M30 ${top + 16}L46 ${top}H475L509 ${top + 34}V${bottom - 25}L484 ${bottom}H56L30 ${bottom - 26}Z`;
      d(framePath, grad(0, top, 0, bottom, "#17283eee", "#091127f9", "#0d1b32f2"), "#52718a", 1.6);
      line(`M30 ${top + 56}V${top + 16}L46 ${top}H119 M414 ${bottom}H484L509 ${bottom - 25}v-30`, ice, 3);
      for (let i = 0; i < 3; i++) line("M" + (457 + i * 9) + " " + (top + 10) + "l16 16", lime, 3);
      const early = timed ? readableEarly(rows, (i) => Boolean(markOf(i)), tickAt(0)) : rows.length;
      // The first step is lit from the start, the next one when its turn comes.
      const turnAt = (i: number) => (i || !early || timed && !heading && startsLate(tickAt(0)) ? tickAt(i) - 0.24 : -1);
      const shownAt = (i: number) => i < early ? 1 : ramp(turnAt(i), turnAt(i) + 0.2);
      rect(80, first, 3, step * rows.reduce((sum, _, i) => sum + (i ? shownAt(i) : 0), 0), "#304460");
      // The line reaches a step together with its tick.
      let reached = ease(ramp(0.4, 3.36));
      if (timed && rows.length > 1) {
        reached = 0;
        for (let i = 1; i < rows.length; i++) reached += ease(ramp(Math.max(tickAt(i - 1), tickAt(i) - 0.5), tickAt(i) + 0.05)) / (rows.length - 1);
      }
      glow(lime, 7, () => rect(80, first, 3, (last - first) * reached, lime));
      // Short steps are set larger, so a brief list still fills its panel.
      setFont(46, 700);
      const brief = timed && Boolean(heading) && rows.every(row => c.measureText(row).width < 300);
      const set = rows.map((str, i) => {
        const featured = !heading && i === 0 && step > 115;
        const size = Math.min(featured ? 54 : brief ? 46 : heading ? 31 : 37, step * 0.56);
        const wide = (text: string) => (setFont(size, featured ? 900 : 700), c.measureText(text).width);
        const lines = wide(str) <= 350 ? [str] : breakLines(str, wide, { width: 350, height: step - 14, max: size, lines: 3, leading: 1.16 }).lines;
        return { featured, lines, h: Math.min(size, (step - 14) / lines.length / 1.16) };
      });
      if (timed) {
        const leave = 1 - smooth(ramp(tickAt(rows.length - 1) + 0.4, tickAt(rows.length - 1) + 0.7));
        // Each step has a bar of its own, so the light is never seen between two rows.
        rows.forEach((_, i) => {
          const y = first + step * i, h = Math.min(step - 10, Math.max(92, set[i].lines.length * set[i].h * 1.16 + 26)), on = ramp(turnAt(i) - 0.04, turnAt(i) + 0.06) * (i + 1 < rows.length ? 1 - ramp(turnAt(i + 1) - 0.02, turnAt(i + 1) + 0.1) : 1);
          if (on > 0) fade(on * (0.3 + 0.7 * leave), () => {
            rect(48, y - h / 2, 444, h, grad(48, 0, 492, 0, lime + "40", lime + "0d"), 14, lime + "8c", 2);
            rect(48, y - h / 2 + 12, 5, h - 24, lime, 3);
          });
        });
      }
      rows.forEach((_, i) => {
        const y = first + step * i,
          start = tickAt(i),
          v = ramp(start, start + 0.38),
          intro = ease(ramp(0.17 + i * 0.15, 0.55 + i * 0.15)),
          hit = sin(PI * v);
        const there = shownAt(i);
        if (!there) return;
        if (i) fade(there, () => rect(129, y - step / 2, 335, 1, "#48617a"));
        const { featured, lines, h } = set[i];
        fade((0.8 + 0.2 * intro) * there, () => {
          const x = 128 + 17 * (1 - intro),
            color = v > 0.12 || (timed && t >= turnAt(i)) ? white : "#bbccde";
          lines.forEach((words, row) => txt(words, x, y + (row - (lines.length - 1) / 2) * h * 1.16, h, 350, featured && !row ? lime : color, featured ? (row ? 800 : 900) : 700, null, 0, 0, "left", h));
        });
        group(82, y, Math.min(1, step / 68) * (1 + 0.17 * hit) * (0.6 + 0.4 * there), 0, () => fade(there, () => {
          halo(0, 0, 52, lime + (v > 0.25 ? "39" : "10"));
          const turn = timed && t >= turnAt(i);
          if (!markOf(i)) return disc(0, 0, 9, v > 0.05 || turn ? lime : "#64839e");
          disc(0, 0, 25, "#112338", v > 0.05 || turn ? lime : "#64839e", turn ? 3.5 : 2);
          if (v < 0.45) txt(markOf(i).padStart(2, "0"), 0, 0, 20, 41, turn ? lime : ice, 700);
          if (v > 0) disc(0, 0, 25 * ease(v), lime);
          if (v > 0.24) check(0, 0, 23, ramp(0.24, 0.92, v), "#091425", 5);
        }));
        if (v > 0 && v < 1) {
          fade(1 - v, () => disc(82, y, 26 + 28 * v, null, lime, 2));
          halo(140 + 318 * v, y, 73, lime + "2e");
        }
      });
    }
    const lift = sin(t * 4);
    if (shown) {
      c.save();
      // Smaller and to the left, with the whole desk still in the picture.
      c.translate(212, 922);
      c.scale(0.88, 0.88);
      c.translate(-270, -922);
      bot(t, tickAt(rows.length - 1) + 0.1);
      c.restore();
      stepBubble(rows, tickAt, t);
      for (let i = 0; i < 3; i++) star([470, 42, 504][i], [830, 640, 884][i] + lift * 6, 10 + sin(t * 6 + i) * 4, i === 1 ? ice : lime);
      halo(275, 948, 170, "#46adfc26");
      return;
    }
    floatIcon(74, 651 + lift * 14, 0.76 + 0.18 * sin(3 * t), -0.27 + 0.12 * lift, 0);
    floatIcon(455, 686 - 16 * lift, 0.9 + 0.22 * sin(4 * t), 0.16 * sin(2 * t), 1);
    floatIcon(76, 803 - 13 * lift, 0.68 + 0.28 * back(ramp(2.85, 3.3)), 0.14 * lift, 2);
    bot(t, timed && rows.length ? tickAt(rows.length - 1) + 0.1 : undefined);
    for (let i = 0; i < 3; i++)
      star([439, 109, 473][i], [599, 714, 791][i] + lift * 6, 10 + sin(t * 6 + i) * 4, i === 1 ? ice : lime);
    halo(275, 948, 170, "#46adfc26");
  }

  c.save();
  c.lineJoin = "round";
  c.lineCap = "round";
  if (only) {
    prop(only.kind, only.seconds);
    c.restore();
    return;
  }
  if (cue) board();
  else if (config.templateId === "doodle.before-after-split") split();
  else if (scripted) hookCard();
  else hook();
  grain(c);
  c.restore();
}
