// Where a line of Thai or English may end without changing what it says. Thai puts no space
// between words, and the dictionary only knows words: "เสีย|เวลา", "สกปรก|หมอขอแนะนำ". So a place is
// only good when the words around it are known to open or to close a phrase. Everything else is
// "not known", and the title, the cards and the captions use it last or not at all.
import { baseGraphemeCount } from "./card-line-budget";
import { getActiveCompounds } from "./thai-compounds";
import { getActiveLoanwords, loanwordSpansForTerms } from "./thai-loanwords";
import { ENDS_IN_NAME, isShare, motionQuantities, opensShare } from "./thai-quantities";
import { compoundSpans, mendWordEdges } from "./thai-word-pieces";

/** 0 between two phrases, 1 before a word that opens one, 2 likely, 4 not known. */
export type BreakCost = 0 | 1 | 2 | 4;
export type PhraseBreak = { index: number; cost: BreakCost };
export const UNKNOWN_BREAK = 4 as const;

const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("th", { granularity: "word" }) : null;
const HAS_THAI = /[\u0E00-\u0E7F]/u;
const DIGIT = "0-9๐-๙";

const list = (words: string) => new Set(words.split(/\s+/u).filter(Boolean));

/** Words the dictionary reads as two or more. */
const WHOLE = `โต๊ะทำงาน โต๊ะอาหาร เก้าอี้ทำงาน คนทำงาน เดินหนี เดินทาง มาถึง ไปถึง เงียบหาย ค่าโดยสาร ค่าเดินทาง ค่าเช่า ค่าอาหาร สมัยก่อน สมัยนี้ สมัยนั้น แชต แชท ลูกค้า ลูกบ้าน แม่ค้า พ่อค้า ร้านค้า ร้านอาหาร คนไข้ น้ำเงิน ห้องสมุด หม้อหุงข้าว ไม้แขวนเสื้อ ตู้เย็น
  วันนี้ วันนั้น วันก่อน วันหนึ่ง วันละ คืนนี้ คืนนั้น คืนละ เช้านี้ เย็นนี้ เดือนนี้ เดือนหน้า เดือนละ เดือนที่แล้ว ปีนี้ ปีหน้า ปีละ ปีที่แล้ว ตอนนี้ ตอนนั้น
  สัปดาห์นี้ สัปดาห์ละ อาทิตย์นี้ อาทิตย์ละ ชั่วโมงละ นาทีละ ครั้งละ คนละ ชิ้นละ แก้วละ ชามละ จานละ กิโลละ ตัวละ ถุงละ กล่องละ ใบละ คู่ละ ชุดละ ข้างละ หัวละ มื้อละ
  เมื่อวาน เมื่อคืน เมื่อเช้า เมื่อก่อน เมื่อไหร่ เมื่อไร พรุ่งนี้ ทุกวัน ทุกคืน ทุกเช้า ทุกเย็น ทุกเดือน ทุกปี ทุกครั้ง ทุกสัปดาห์ ทุกอาทิตย์ ทุกคน ทุกอย่าง ทุกวันนี้
  หลายคน บางคน หลายครั้ง หลายวัน หลายปี ใช่ไหม รู้ไหม จริงไหม ได้ไหม ดีไหม หรือเปล่า เท่าไหร่ เท่าไร ยังไง อย่างไร ที่สุด ทันที เท่านั้น เพราะว่า เพราะฉะนั้น
  หลังจาก หลังจากที่ ก่อนที่ ก่อนที่จะ ทั้งที่ ขณะที่ ในขณะที่ ตอนที่ เวลาที่ ถึงแม้ ถึงแม้ว่า แม้ว่า จนกว่า จนถึง จนกระทั่ง นอกจาก
  คุณยาย คุณตา คุณย่า คุณปู่ คุณแม่ คุณพ่อ คุณหมอ คุณครู ผู้หญิง ผู้ชาย ผู้ใหญ่ ผู้สูงอายุ เสียเวลา ใช้เวลา เสียเงิน เสียใจ ดีใจ ตั้งใจ สนใจ มั่นใจ เข้าใจ ตัดสินใจ
  ขายของ ซื้อของ เจ้าของ ลาออก แนะนำ รับเชิญ เริ่มต้น เงินเดือน เงินเก็บ เงินออม ค่าใช้จ่าย ค่าไฟ ค่าน้ำ ค่าแรง รายได้ รายจ่าย กำไร ขาดทุน ลดน้ำหนัก น้ำหนัก ออกกำลังกาย
  งานประจำ ปากซอย ไม่ใช่ ไม่ใช่แค่ ไม่ต้อง ไม่มี ไม่เคย ไม่ควร ไม่อยาก ไม่ได้ ไม่เคยมี หมอบอก หมอบอกว่า ครูบอก ครูบอกว่า ลูกค้า สมัครงาน แกะกล่อง หูฟัง ไร้สาย เครื่องดูดฝุ่น ก๋วยเตี๋ยวเรือ ผิดหวัง สมหวัง หรือยัง เท่าไหร่ จริงหรือเปล่า
  ร้อยละ กลางคืน กลางวัน ตอนกลางคืน ตอนกลางวัน ตอนเช้า ตอนเย็น ตอนดึก แค่ไหน รู้หรือไม่ กล้วยแขก ร้านสะดวกซื้อ กระเป๋าเดินทาง ข้างใน ข้างบน ข้างนอก ข้างล่าง ด้านใน ด้านบน ค้นพบ เปลี่ยนแปลง ห้างสรรพสินค้า ไข่ดาว โหมดกลางคืน ของแถม ของขวัญ ของฝาก
  หมู่บ้าน โรงเรียน โรงพยาบาล รถไฟฟ้า มือถือ โทรศัพท์มือถือ ภาษาอังกฤษ สุขภาพ กล้วยทอด เมนูลับ พนักงาน บัตรเครดิต ร้านกาแฟ กาแฟสด ตั้งเป้า ประหยัดเงิน มีแต่ เอาแต่ ได้แต่ ตั้งแต่
  ล่วงหน้า กล้ามเนื้อ ตรวจสอบ ปักหมุด ทั่วประเทศ ทั่วโลก ขั้นต่ำ ส่วนกลาง ค่าส่วนกลาง ค่าส่ง ชานม ยอดขาย กระดูกหมู กระดูกไก่ สายชาร์จ ฟิล์มกระจก ดื่มน้ำ ตื่นนอน น้ำซุป ล้างหน้า ล้างแอร์ ล้างมือ แปรงฟัน สระผม ตัดผม
  ครีมกันแดด กันแดด ยาสีฟัน เครื่องซักผ้า ใบเสร็จ ดอกเบี้ย ประกันชีวิต ประกันสังคม ห้องน้ำ ห้องนอน ห้องครัว ห้องนั่งเล่น หน้าต่าง ลูกชิ้น หมูปิ้ง หมูกรอบ ไก่ทอด ข้าวมันไก่ ข้าวเหนียว ข้าวซอย ข้าวผัด ส้มตำ
  น้ำแข็ง น้ำปลา น้ำตาล น้ำมัน น้ำหวาน น้ำเปล่า อาหารเช้า อาหารกลางวัน อาหารเย็น ลูกน้อง หัวหน้า เจ้านาย ลูกจ้าง นายจ้าง เพื่อนร่วมงาน ทำงาน ทำบุญ ทำความสะอาด ทำอาหาร ขนนก โครงกระดูก
  ภาคเหนือ ภาคใต้ ภาคกลาง ภาคอีสาน ภาคตะวันออก ภาคตะวันตก ภาคตะวันออกเฉียงเหนือ`.split(/\s+/u);

/** A line never ends after these: they need the word that follows. */
const HANGS = list(`และ หรือ แต่ เพราะ เพราะว่า เพื่อ เพื่อให้ ซึ่ง โดย ถ้า หาก ว่า กับ ของ ที่ ใน จาก เมื่อ จึง เช่น สู่ ตาม บน ใต้ ตั้งแต่ ระหว่าง ภายใน สำหรับ ด้วย ถึง ผ่าน
  หลังจาก หลังจากที่ ก่อนที่ ก่อนที่จะ ทั้งที่ ขณะที่ ในขณะที่ ตอนที่ เวลาที่ ถึงแม้ ถึงแม้ว่า แม้ แม้ว่า จนกว่า จนถึง จนกระทั่ง นอกจาก จน พอ ก่อน หลัง ตอน ช่วง
  ทุก ไม่ ไม่ใช่ ไม่ใช่แค่ ไม่ต้อง ไม่เคย ไม่ควร ไม่อยาก ไม่มี จะ กำลัง ต้อง ควร ยัง ให้ คือ เป็น แค่ เพียง อย่า อย่าเพิ่ง เพิ่ง อยาก เคย มัก มักจะ อาจ อาจจะ คง น่าจะ ถูก โดน ตลอด
  หลาย บาง แต่ละ อีก ทั้ง ยิ่ง ก็ เลย ขอ ช่วย ทำให้ มีแต่ เอาแต่ ได้แต่ กี่ ต่อ แบบ ลอง เป็นเวลา เหมือน สิ้น
  การ ความ ผู้ นัก ชาว ช่าง เครื่อง น่า ห้อง โรง หมู่ ต้น เรื่อง สิ่ง คุณ ร้าน คน ตัว หัว ลูก แม่ พ่อ น้ำ ข้าว หน้า วัน เดือน ปี คืน ข้อ ครั้ง ชั้น สี ยา ใบ เส้น สาย รุ่น ค่า ราย เจ้า
  ทำ ใช้ มี ได้ รับ ใส่ กิน ซื้อ ขาย เสีย เปิด ปิด หา ดู ตั้ง ลด เพิ่ม เก็บ จ่าย เจอ พบ ส่ง สร้าง เลือก เรียน สอน บอก ถาม พูด คิด รู้ ชอบ รัก กลัว ช่วย ใกล้ พร้อม เหมาะ จด กด แอด ไร้ เมล็ด`);
/** Of those, the ones that can stand last when a new clause or a place follows: "กลับร้าน | ตอนตีสอง". */
const CAN_REST = list(`ร้าน คน ตัว หัว ลูก แม่ พ่อ น้ำ ข้าว หน้า วัน เดือน ปี คืน ชั้น สี ยา สาย ค่า หลัง ก่อน ขาย กิน ซื้อ ใช้ ทำ เปิด ปิด เรียน สอน รู้ เสีย ได้ พร้อม เลย ด้วย ชอบ จ่าย ถาม พูด คิด`);
/** "พัดลมไร้ใบ | ห้องครัว…": before a space and after the word it belongs to, such a word is the end. */
const ENDS_THING = /[\u0E00-\u0E7F](?:ใบ|เส้น|ต้น|เครื่อง|ห้อง|ข้อ|ครั้ง|เรื่อง|รุ่น|ราย)$/u;
/** "ก่อนใช้แอป | จดบัญชีด้วยสมุด": with what it was done before, so this is not what the app is for. */
const BEFORE_USING = /(?:^|\s)(?:ก่อน|หลัง)(?:ใช้|มี)\S{2,10}$/u;
const DONE_WITH = /^(?:จด|จ่าย|บันทึก|เขียน|คิด|คำนวณ|นับ|ล้าง|ซัก|เช็ด|ขัด|ถู|กวาด|ตัด|ทำ|เก็บ|ส่ง)\S{0,10}ด้วย(?!กัน|ตัว|ความ|นะ|ครับ|ค่ะ)[ก-ฮเ-ไ]/u;
/** "ปวด|หลัง" is the back, "ออมก่อน" is first of all. */
const BODY_BACK = /(?:ปวด|เจ็บ|เมื่อย|นวด|แผ่น|ด้าน|ข้าง|ภาย|เบื้อง|ย้อน|ละคร|บ้าน|ตึก|อาคาร|ห้อง|หนึ่ง|สอง|สาม|[0-9๐-๙]) ?$/u;

/** Nothing on a new line may start with these: they finish the words before them. */
const CLOSES = new RegExp(`^(?:ๆ|นี้|นั้น|โน้น|นั่น|ไหน|ได้(?!ยิน|รับ|กลิ่น)|เลย|กัน(?!แดด|กระแทก|ยุง|น้ำ|ฝน)|อยู่|มา|ไป|ขึ้น|ลง|เข้า|ออก|ไว้|เอง|ดี|มาก|ละ|ล่ะ|แรก|สุดท้าย|ทัน|กว่า|ที่สุด|ยังไง|อย่างไร|อะไร|ไหม|มั้ย|ใช่ไหม|จริงไหม|ได้ไหม|ดีไหม|หรือเปล่า|หรือยัง(?!ไม่|มี|ต้อง|เป็น|ไง)|หรือไม่(?!ก็|มี|ใช่)|เท่าไหร่|เท่าไร|เมื่อไหร่|เมื่อไร|กี่|ที่ไหน|ที่สุด|เท่านั้น|จริง|ทันที|เสมอ|บ้าง|หน่อย|สักที|พอดี|ก็|ว่า|ครับ|ค่ะ|คะ|นะ|จ้า|จ้ะ|ฮะ|เนี่ย|ออนไลน์|ใหม่|เก่า|เล็ก|ใหญ่|เดียว|ต่อ|แทน|ครบ|หมด|เสร็จ|อีก(?:เลย|แล้ว|ครับ|ค่ะ|$)|ด้วย(?:$|กัน|ครับ|ค่ะ|คะ|นะ|เลย|ซ้ำ)|แบบ(?:นี้|นั้น)|แค่(?:ไหน|นี้|นั้น)|ขนาด(?:ไหน|นี้|นั้น)|ก่อน(?:เสมอ|ใคร|เพื่อน)|ถึง ?[0-9๐-๙]|แล้ว(?!ก็|ค่อย|คุณ|เรา|ผม|นัด|ลอง|รีบ|เอา|กด|จะ|พบ|เจอ|เกิด|กลับ|ทำไม|จ่าย|หาย)|ใคร(?!รับผิดชอบ|ต้อง|จ่าย|ควร|เคย|ไม่|อยาก|ยัง|มี|ชอบ|กำลัง|จะ|ที่|ก็|เป็น)|(?:ค่า+|ค้า+|เจ้า|เด้อ|เน้อ|คับ|คร้าบ|ค้าบ)(?![\\u0E00-\\u0E7F]))`, "u");

/** These open a phrase, whatever stands before them. */
const OPENS = /^(?:เพราะ|แต่(?!ละ|ง)|และ|ซึ่ง|เพื่อ|หาก|ถ้า|เมื่อ|ตั้งแต่|ระหว่าง|ภายใน|หลังจาก|ก่อนที่|ทั้งที่|ขณะที่|ในขณะที่|ตอน|สำหรับ|ทำไม|จนกว่า|จนถึง|จนกระทั่ง|ถึงแม้|แม้|โดย|ท่ามกลาง|คือ|ไม่ใช่|ไม่ต้อง|ไม่มี|ไม่เคย|ไม่ควร|ไม่อยาก|มากกว่า|น้อยกว่า|อย่างน้อย|ไม่เกิน|ร้อยละ|วันละ|คืนละ|เดือนละ|ปีละ|สัปดาห์ละ|ครั้งละ|คนละ|ชิ้นละ|แก้วละ|ชามละ|จานละ|กิโลละ|ตัวละ|ถุงละ|กล่องละ|ใบละ|คู่ละ|ชุดละ|มื้อละ|หัวละ|เหลือแค่|เหลือเพียง|พร้อมกับ|เป็นเวลา|แล้วก็|แล้วค่อย|แล้วคุณ|แล้วเรา|แล้วผม|แล้วเกิด|แล้วกลับ|แล้วหาย|แล้วทำไม|เดี๋ยว(?!นี้)|เริ่ม(?:วันที่|วันนี้|พรุ่งนี้| ?[0-9๐-๙]{1,2} ?(?:มกรา|กุมภา|มีนา|เมษา|พฤษภา|มิถุนา|กรกฎา|สิงหา|กันยา|ตุลา|พฤศจิกา|ธันวา))|อย่าลืม|อย่า(?!ง))/u;
const MONTHS = "มกรา|กุมภา|มีนา|เมษา|พฤษภา|มิถุนา|กรกฎา|สิงหา|กันยา|ตุลา|พฤศจิกา|ธันวา|[ก-ฮ]{1,2}\\.[ก-ฮ]\\.";
/** A relative clause, an owner, a purpose: good places, unless the verb before them needs them. */
const OPENS_AFTER: Array<[RegExp, RegExp]> = [
  [new RegExp(`^เริ่ม ?(?:วันที่|วันนี้|พรุ่งนี้|[${DIGIT}]{1,2} ?(?:${MONTHS}))`, "u"), /(?:จะ|ไม่|ให้|เพิ่ง|กำลัง|ต้อง|และ|หรือ|ที่|ก็)$/u],
  [/^ที่(?!สุด|ไหน|ดิน|นอน|นั่ง|จอด|พัก|ปรึกษา|อยู่|ชาร์จ|รัก|ว่าการ)/u, /(?:แรก|ครั้ง|ตอน|วัน|คน|ข้อ|ชั้น|อันดับ|ขั้น|เล่ม|ปี|เดือน|บท|ภาค|หน้า|พื้น|สถาน|เจ้าหน้า|อยู่|ไว้|ทันที|เท่า|กว่า|เรื่อง|สิ่ง|อย่าง|ไป|มา|ก่อน|หลังจาก|ขณะ|ทั้ง|เวลา)$/u],
  [/^ของ/u, /(?:ใช้|เปลี่ยน|ทิ้ง|แถม|ลืม|แบ่ง|ย้าย|กิน|เอา|ขาย|ซื้อ|เก็บ|ส่ง|ทำ|เจ้า|รับ|มี|เป็น|จัด|แพ็ก|แพ็ค|เลือก|ขน|ยก|สั่ง|หา|ฝาก|ให้|หยิบ|วาง)$/u],
  [/^(?:ใจกลาง|ย่าน|ริม(?!ฝีปาก)|กลาง(?:เมือง|กรุง|ป่า|ทะเล|ถนน|หมู่บ้าน))/u, /(?:อยู่|ที่|ใน|จาก|ถึง|ไป|มา|คือ|เป็น|มี|แถว|เมือง|บ้าน|ร้าน|ถนน|ตลาด|โรงแรม|ที่พัก|สวน)$/u],
  [/^(?:บน|ใต้|ใน)/u, /(?:(?:ลง|เข้า|ขึ้น|ออก)(?:ไป|มา)?|ข้าง|ด้าน|ภาย|ชั้น|อยู่|ห้อง|เบื้อง|ส่วน|ตก|หล่น|ร่วง|วาง|นั่ง|นอน|ยืน|ลอย|แขวน|ซ่อน)$/u],
  [/^ผู้/u, /(?:ให้|เป็น|หา|ของ|ที่|กับ|จาก|มี)$/u],
  [/^จาก/u, /(?:(?<!ลา)ออก|หลัง|มา|ได้|เริ่ม|เกิด|นอก|ห่าง|ต่าง|พ้น|กลับ)$/u],
  [/^กับ/u, /(?:เหมาะ|เกี่ยว|คู่|พร้อม|ร่วม|เท่า|ตรง|คุย|เจอ|พบ|อยู่|กับ)$/u],
  [/^ให้/u, /(?:ทำ|ช่วย|ขอ|อยาก|บอก|ต้องการ|ส่ง|แนะนำ|มอบ|จ่าย|ซื้อ|สอน|ยอม|สั่ง|เตือน|ปล่อย|เอา|แจก|โอน|คืน|พา|เพื่อ|จะ|เคย|ไม่|จัด|หา|เลือก|เปิด|ดู|เล่า)$/u],
  [/^แบบ(?!ฝึก|ทดสอบ|แผน|ฟอร์ม)/u, /(?:หลาย|ทุก|หนึ่ง|สอง|สาม|สี่|ห้า|ต้น|ตาม|รูป|เต็ม|เป็น|ทำ|เอา|คือ|มี|ออก|[0-9๐-๙]) ?$/u],
  [/^ลอง/u, /(?:ไม่|จะ|ได้|เคย|ผม|ฉัน|เรา|เขา|อยาก|ควร|ต้อง|ให้|มา|ไป|คน|ขอ|ก็|แค่|เพิ่ง|กำลัง|ที่)$/u],
  [/^(?:แค่|เพียง)(?!ไหน|นี้|นั้น)/u, /(?:ใช่|เหลือ|ใช้|มี|ขาด|ต้อง|เป็น|อีก|ทำ|กิน|จ่าย|ราคา|ละ|นอน|ขอ|ได้|ห่าง|อยู่|ไหน|มาก|น้อย|นาน|ไม่|คือ)$/u],
  [/^ก่อน(?!ถึง|ก็|แล้ว|ค่อย|เลย|นะ|เสมอ|ใคร|เพื่อน|ครับ|ค่ะ|คะ|$)/u, /(?:เมื่อ|วัน|ปี|เดือน|คืน)$/u],
  [/^หลัง(?!คา|อาน|บ้าน|นี้|นั้น|แรก|ใหญ่|เล็ก|$)/u, BODY_BACK],
  [/^จน(?!จะ|$)/u, /(?:ยาก|คน|รวย|ความ)$/u],
  [/^ด้วย/u, /(?:ไป|มา|อยู่|นั่ง|นอน|กิน|ช่วย|เล่น)$/u],
  [/^หน้า(?:ร้าน|สวน|บ้าน|ปากซอย|โรงเรียน|สถานี|ตึก|ประตู|ตลาด|วัด|หมู่บ้าน|โรงงาน|ออฟฟิศ|ฝน|หนาว|ร้อน)/u, /(?:ไป|มา|ที่|ใบ|จัด|แต่ง|เปิด)$/u],
  [/^หรือ/u, /(?:หรือ)$/u],
];
/** Verb and result, "นอน|ไม่หลับ", stay together. */
const NOT_RESULT = /^ไม่(?:ได้(?=$|\s|แล้ว|เลย|ครับ|ค่ะ|คะ|นะ|เพราะ|ถ้า|อีก|สัก|จริง|มาก|ก็|แต่)|เป็น(?=$|\s|แล้ว|เลย|สักที|เวลา|ท่า|ภาษา|ระเบียบ|จังหวะ)|ออก|หลับ|ทัน|ไหว|ขึ้น|ลง|ถูก|เจอ|เห็น|พอ|หมด|จบ|เสร็จ|อยู่|รอด|ติด|เลิก|สำเร็จ|ถึง|ตรง|เข้า|รู้เรื่อง|ค่อย)/u;

const SUBJECTS = "ผม|ดิฉัน|ฉัน|เขา|เธอ|คุณ|มัน|เรา|พวกเรา|หมอ|ครู|ช่าง|ลูกค้า|ใคร|ทุกคน|หลายคน|บางคน|คนไทย|แอดมิน|ทีมงาน|ร้านเรา|แม่|พ่อ|พี่|น้อง|ยาย|ป้า|ลุง|แฟน";
const SAYS = "จะ|ก็|เลย|ไม่|ต้อง|เคย|อยาก|ขอ|มี|ได้|กำลัง|ยัง|ควร|ว่า|ใช้|คิด|เป็น|อาจ|มัก|ถึง|เพิ่ง|ชอบ|คง|พา|บอก|เล่า|แนะนำ|เจอ|ลอง";
/** Somebody and what they do: a new clause, unless the words before are waiting for a person. */
const SOMEBODY = new RegExp(`^(?:(?:${SUBJECTS})(?:${SAYS})|ใคร(?:รับผิดชอบ|จ่าย))`, "u");
const TAKES_PERSON = /(?:บอก|ถาม|ให้|ช่วย|หา|พบ|รัก|เตือน|สอน|เห็น|เชื่อ|เชิญ|เรียก|ฟัง|รอ|คุย|พา|พวก|ไทย|รุ่น|บ้าน|ร้าน|ทีม|บริษัท|เมือง|ตัว|ใจ|เส้น|ทรง|ตัด|สระ|สี|ดูแล|คุณ|ไป|มา|คน|เพื่อน|แฟน|ลูก|สำหรับ)$/u;
const PRONOUN = /^(?:ใคร|ผม|ฉัน|ดิฉัน|เขา|เธอ|คุณ|เรา|มัน)$/u;
/** "แม่ค้า | อย่างเรา | จะอยู่ยังไง": who somebody is like. "ทุกอย่าง | เราจัดให้" is not that. */
const LIKE = /(?<!ทุก|หลาย|บาง|บ้าง|แต่ละ|สอง|สาม|สี่|ห้า|[0-9๐-๙] ?)อย่าง$/u;
const LIKE_WHOM = /^อย่าง(?:ผม|ฉัน|ดิฉัน|เขา|เธอ|คุณ|เรา|พวกเรา)/u;
/** Money, sales, people that change by themselves: "ด้วยสมุด | เงินหายเดือนละสามพัน". */
const THING_CHANGES = /^(?:เงิน(?:เก็บ|เดือน|ออม)?|ยอด(?:ขาย|ขายของ|วิว|โอน)?|รายได้|กำไร|ราคา|ลูกค้า|ต้นทุน|อุณหภูมิ|ระดับน้ำ|ดอกเบี้ย|ค่าเงิน|ค่าเช่า|ค่าโดยสาร|ค่าไฟ|ค่าใช้จ่าย|หนี้|น้ำหนัก|ผิว|ผม|สิว|รถ|แอร์|แบต|เน็ต|ของ|ชีวิต|ร่างกาย|สมอง|กล้ามเนื้อ|หัวใจ|สุขภาพ)(?:ของ)?(?:ฉัน|ผม|เรา|คุณ|เขา|เธอ)?(?:ก็)?(?:หาย|หมด|เหลือ|เพิ่ม|ลด|ตก|พุ่ง|โต|ขึ้น|หนี|ไม่|พัง|เสีย|ดับ|ร่วง|เข้า|กลับมา|เปลี่ยน|เกิด|จะ|ยัง|เริ่ม|ถึง)/u;
const MAKES_THING = /(?:ทำ|หา|ได้|เก็บ|ให้|เห็น|เพิ่ม|ดัน|ดู|นับ|โอน|ยืม|ถอน|ฝาก|กลัว|รู้|เจอ|พบ|แก้|ซ่อม|มี|ใช้|ใส่|เสีย|เล่น|ขับ|เปิด|ปิด|ซื้อ|ขาย|เจ้า|เป็น|กัน|ลด|คุม|จ่าย|ปลด|ใช้)$/u;
/** "14 จังหวัดภาคใต้ | ฝนตกหนัก": weather and accidents bring their own subject. */
const NATURE = /^(?:ฝน(?:จะ|ยัง|ก็)?ตก|น้ำ(?:จะ|ยัง|ก็)?ท่วม|ไฟไหม้|ไฟดับ|รถติด|พายุเข้า|แผ่นดินไหว|หิมะตก|ดินถล่ม|อากาศ(?:จะ)?(?:ร้อน|หนาว|เย็น|เปลี่ยน))/u;
const OF_NATURE = /(?:ที่|ให้|เห็น|รูป|ภาพ|คลิป|ข่าว|วัน|ตอน|ช่วง|หน้า|ฤดู|เจอ|โดน|กลัว|หนี|ลุย|ไม่|มี|เหตุ|เสียง|ปัญหา|กัน|ทน|รับ|คุ้มครอง|ประกัน|แก้|สัญญาณ|ก่อน|หลัง|จาก|กับ|การ|ความ|ถ้า|เพราะ|เวลา|เมื่อ)$/u;
/** "มีขนนกสีดำ | ตกบนพื้น": where it is or falls stays with its place. */
const LIES = /^(?:ตก|หล่น|ร่วง|วาง|นั่ง|นอน|ยืน|ลอย|แขวน|ซ่อน)(?:อยู่)?(?:บน|ใต้|ใน|ข้าง|ริม|กลาง|หน้า|หลัง)/u;
/** "ลูกค้าเรา", "แถวผม": whose it is, no new subject. */
const OWNED = /(?:ลูกค้า|แถว|พนักงาน|ทีม|ทีมงาน|ร้าน|บ้าน|บริษัท|แบรนด์|เพจ|ช่อง|แมว|หมา|ลูกน้อง|เจ้านาย|หัวหน้า|เพื่อน|แฟน|แม่|พ่อ)$/u;
const OWNER = /^(?:เรา(?!ะ)|พวกเรา|ผม(?!ร่วง|หงอก|แห้ง|เสีย|ยาว|สั้น|มัน|บาง)|ฉัน|เขา|เธอ|คุณ(?!ภาพ|ค่า|ยาย|ตา|ย่า|ปู่|แม่|พ่อ|หมอ|ครู|สมบัติ))/u;
/** "เพิ่ม|เป็น 28%", "ลิงก์|หน้าไบโอ": one thing in two words, however well the second one opens a line elsewhere. */
const TIED: Array<[RegExp, RegExp]> = [
  [/เอง$/u, /^กับมือ/u],
  [/(?:เพิ่ม|ลด|ขึ้น|ลง|เปลี่ยน|กลาย|เหลือ)$/u, /^เป็น/u],
  [/ลิ้?ง(?:ก์|ค์)?$/u, /^(?:หน้า|ใน|ใต้|ด้าน|ข้าง|ที่)(?:ไบโอ|โปรไฟล์|คลิป|โพสต์|คอมเมนต์|ล่าง)/u],
  [/[\u0E00-\u0E7F]$/u, /^(?:ภาค(?:เหนือ|ใต้|กลาง|อีสาน|ตะวัน)|ไร้[ก-ฮ])/u],
];
/** "รถเมล์|สาย 8", "คอนโด|ชั้น 24": which one it is. */
const WHICH_NUMBER = new RegExp(`^(?:สาย|ห้อง|รุ่น|ชั้น|เบอร์|ประตู|ซอย|ช่อง|โซน|ขบวน|เลขที่|เวอร์ชัน) ?[${DIGIT}]`, "u");
/** What happens to something or what somebody will do: it can go below who or what it is about. */
const HAPPENS = /^(?:จะ|กำลัง|ต้อง|ควร|ยัง|เคย|ไม่|ถูก|เพิ่ง|หาย|เกิด(?!ใหม่|เหตุ)|ลาออก|ขาดทุน|ดับ|พัง|หนี|โกง|ทำให้|กลายเป็น|เสียเวลา|ใช้เวลา|เสียเงิน|ต่างกัน|แพง|เหลือ|ลดลง|ลดเหลือ|พุ่ง|ร่วง|เพิ่มขึ้น|ขายดี|มี(?!ด))/u;
/** It says something about somebody, so it can be a whole thought. */
export const TELLS = /(?:เปิด|ปิด|เดิน|นั่ง|นอน|ตื่น|หยุด|เริ่ม|เลือก|เก็บ|ลด|เพิ่ม|ใช้|ซื้อ|ขาย|ส่ง|บอก|ถาม|รอ|กลับ|พบ|เจอ|ลอง|ช่วย|ดัง|ปรับ|ได้|ทำ|สร้าง|หัน|ชนะ|แพ้|กิน|ทิ้ง|เขียน|เล่า|สอน|หาย|จะ|กำลัง|ต้อง|ควร|ยัง|เคย|ไม่|ถูก|เกิด|ลาออก|ขาดทุน|ดับ|พัง|หนี(?!้)|โกง|แพง|เหลือ|มี|เป็น|คือ|ขึ้น|ลง|ออก|เข้า|มา|ไป|ห้าม|อยาก|อยู่|เสีย|จ่าย|รับ|คิด|รู้|ชอบ|รัก|กลัว|เรียน|ดี|แตก|ตก|เห็น|พูด|วิ่ง|เที่ยว|ดู|ฟัง|อ่าน|เล่น|ปวด|เจ็บ|ป่วย|ตาย|เกษียณ|แต่งงาน|ย้าย|ยื่น|จอง|สมัคร|โอน|ผ่อน|แจ้ง|ประกาศ|ลงทะเบียน)/u;
/** After a person, or after "this one", an everyday verb opens what they do. After another word it may be one name: "ร้านสะดวก|ซื้อ". */
const DOES = /^(?:เปิด|ปิด|เดิน(?!ทาง)|นั่ง|นอน|ตื่น|หยุด|เริ่ม|เลือก|เก็บ|ลด|เพิ่ม|ใช้|ซื้อ|ส่ง|บอก|ถาม|รอ|กลับ|พบ|เจอ|ลอง|ช่วย|ดัง|ปรับ|ได้|ทำ|สร้าง|หัน|ชนะ|แพ้|เช็[กค]|กิน|ทิ้ง|เขียน|เล่า|หาย)/u;
const PEOPLE = String.raw`นี้|นั้น|หนึ่ง|คนเดียว|วันนี้|เมื่อคืน|เมื่อวาน|ลูกค้า|พนักงาน|แม่ค้า|พ่อค้า|เจ้าของ|เจ้าของร้าน|ตำรวจ|คนไทย|ชาวบ้าน|นัก\S{3,12}|คุณ(?:ยาย|ตา|ย่า|ปู่|แม่|พ่อ|หมอ|ครู)|เพื่อน|แฟน|หัวหน้า|เด็ก ?ๆ|หลายคน|ทุกคน|ส่วนใหญ่`;
const WHO = new RegExp(`(?:${PEOPLE})$`, "u");
/** "กลัวลูกค้าหนี", "ให้พนักงานหยุด": who does it is part of what is feared or wished. */
const OF_WHOM = new RegExp(`(?:กลัว|ห่วง|กังวล|ให้)(?:คน|เขา|เรา|ลูก|${PEOPLE})$`, "u");
/** "ถ้าอยากได้ผิวใส | ก็ต้องทาทุกวัน": the first half is over. */
const FIRST_HALF = /(?:^|\s)(?:จะ|ถ้า|พอ|ถึง|แม้|หาก)\S{8,}$/u;
const SECOND_HALF = /^ก็(?!ได้|ดี|ตาม|เลย|คือ|แล้ว|พอ|$)\S{3,}/u;
const WHICH_ONE = /^(?:ผืน|ใบ|คัน|อัน|ขวด|เล่ม|เครื่อง|แผ่น|ด้าม|ชิ้น|กระปุก|กล่อง|ซอง|หลัง)(?:เดิม|เดียว|นี้|นั้น|ไหน|แรก|ใหม่)/u;
const RUN_OUT = /^(?:สต[็๊]อ[กค]|อายุ|เวลา|แรง|ตัว|เงิน|สิทธิ|โปร|หวัง|ไฟ|กำลัง|แก้ว|ขวด)/u;
/** A verb after these is part of a name or of a longer verb. */
const HOLDS_VERB = /(?:การ|ความ|วิธี|คน|ผู้|ที่|นัก|ช่าง|ร้าน|ห้อง|ของ|เครื่อง|ไม่|จะ|ให้|ได้|ต้อง|อยาก|กำลัง|ยัง|เคย|มา|ไป|เพิ่ง|แล้ว|ก็|จน|ๆ|ถึง|รถ|ตู้|โต๊ะ|เตียง|เก้าอี้|เสื้อ|ชุด|ปุ่ม|เงิน|ตัว|ใจ|หัว|ปาก|มือ|ตา|หู|อย่า|เพื่อ|เริ่ม|หยุด|ลอง|ช่วย|รอ|นั่ง|นอน|กลับ|เดิน)$/u;

/** After these the subject follows, so it can stand on its own line. */
export const INTRODUCES = /(?:(?<!ต่อ|เปลือง|เนื้อ|รู้|ได้|หา)เรื่อง|(?<!ไม่)ว่า|(?<=^|มา|จะ|ขอ(?=แนะ)|วันนี้|ครับ|ค่ะ|คะ|\s)(?:แนะนำ|พูดถึง|รีวิว|แจก|รวม|ตอบ|สอน|พาไป|พามา|แกะกล่อง|ตำนาน|เปิดตัว)|(?<=[ก-ฮ]\.)ประกาศ|(?<!ไม่มี|หลาย|[0-9๐-๙] ?)วิธี|รู้ไหม|รู้มั้ย|รู้หรือไม่)$/u;
/** A phrase that is over: a polite word, a question word, "since last night". */
/** "เก็บกุญแจ | เข้ากระเป๋า": where something is put. */
const INTO = /^(?:เข้า|ลง|ขึ้น)(?:ใน)?(?:กระเป๋า|บ้าน|ตู้|บัญชี|ห้อง|กล่อง|รถ|อ่าวไทย|เน็ต|โซเชียล|ถัง|หม้อ|กระทะ|แก้ว|ตะกร้า|ระบบ|เครื่อง)/u;
const GOES = /(?:เดิน|กลับ|วิ่ง|ขับ|พา|ไป|มา|จะ|ได้|ไม่|ต้อง|อยาก|คน|ลูกค้า|ห้าม|ให้|ผม|เรา|เขา|เธอ|คุณ|ก่อน|หลัง|ตอน|ที่|เพิ่ง|กำลัง|แอบ|ขโมย|ใคร|แล้ว|โยน|ใส่|เท|ปีน|ก้าว|เลื่อน|ย้าย)$/u;
const AFTER_LOSS = /^(?:ทำ|แจ้ง|ต้อง|ใคร|หาที่ไหน|ตาม|ไม่ต้อง)/u;
const PHRASE_OVER = /(?:ครับ|ค่ะ|คะ|นะ|จ้า|ไหม|มั้ย|หรือเปล่า|หรือยัง|ที่สุด|เท่านั้น|แล้ว|(?:ได้|ไป|กัน|มาก|ดี|หมด|นี้|ไว้)เลย|ทันที)$/u;
/** "สมัคร | Fitness": the name in Latin letters is what it is about. */
const TAKES_NAME = /^(?:สมัคร|โหลด|ดาวน์โหลด|ติดตั้ง|อัปเดต|เล่น|ผ่าน|ย้าย|แชร์|คุย|สั่ง|เปลี่ยน|ชื่อ|ร้าน|แอป|เว็บ|เพจ|ไอดี|ไลน์|แบรนด์|ยี่ห้อ)$/u;
const HALF_MORE = /(?:ชั่วโมง|วัน|คืน|เดือน|ปี|เท่า|นาที|โล|กิโล|ขีด|สัปดาห์|อาทิตย์|ล้าน|แสน|หมื่น|พัน|ร้อย|บาท|[0-9๐-๙]) ?ครึ่ง$/u;
const WENT = /(?:กลับ|ออก|เข้า|ลง|ขึ้น|เดิน|วิ่ง|ขับ)(?:ไป|มา)$/u;
const HAS_NO_COLOUR = String.raw`(?:อากาศ|ลม|ความ\S{1,8}|กลิ่น|รส|เวลา|(?:ไกล|มาก|สูง|ใหญ่|เร็ว|ช้า|นาน|เย็น|ร้อน|สว่าง|มืด)(?:ขึ้น|ลง))`;
const COLOURLESS = new RegExp(`${HAS_NO_COLOUR}$`, "u");
const COLOUR_ACTS = new RegExp(`${HAS_NO_COLOUR}สี[^\\s]{2,6}$`, "u");
const NUMBER_WORD = /(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|เอ็ด|ยี่|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน)$/u;
const STARTS_NUMBER = /^(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|ยี่สิบ|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน|ครึ่ง|หลาย)/u;
/** What a number counts: "48,250 ถุง". It never starts a line of its own. */
const COUNTED = /^(?:มิล(?!ค์)|เดซิเบล|กระถาง|ล้าน|แสน|หมื่น|พัน|ร้อย|สิบ|ถุง|ขวด|กล่อง|ชิ้น|อัน|ใบ|ตัว|คน|ราย|เล่ม|แก้ว|จาน(?!เบรก|หมุน|ดาวเทียม)|ชาม|คู่|ชุด|เม็ด|ซอง|แผ่น|ก้อน|ลูก|ต้น|ดอก|คัน|หลัง|เครื่อง|เรื่อง|ข้อ|วิธี|อย่าง|แบบ|ประเภท|ชนิด|ขั้น|ครั้ง|รอบ|หน้า|บท|ตอน(?!อายุ|ที่|นั้น|นี้|กลาง|เช้า|เย็น|ดึก|ตี|เริ่ม|สิ้น)|กิโล|กก|กรัม|ขีด|ลิตร|มล|เมตร|ซม|มม|ไร่|ตารางเมตร|ตร\.?ม|โมง|ทุ่ม|นาฬิกา|น\.|นาที|วินาที|ชั่วโมง|วัน|คืน|สัปดาห์|เดือน|ปี|บาท|สตางค์|ดอลลาร์|เท่า|เปอร์เซ็นต์|%|องศา|วัตต์|โวลต์|นิ้ว|ฟุต|กลุ่ม|ทีม|ห้อง|ชั้น|สาขา|ร้าน|ที่นั่ง|ที่(?=$|\s)|มื้อ|คำ|ประโยค|คลิป|โพสต์|วิว|ไลก์|ออเดอร์|รายการ|บิล|แห่ง|เม้นท์|คะแนน|แต้ม|กะรัต|เส้น|ม้วน|กระปุก|หลอด|ห่อ|แพ็[กค]|โหล|ลัง|ฟอง|หยด|ช้อน|ถ้วย|ไม้|ลำ|สาย|ฉบับ|ประเทศ|จังหวัด|บริษัท|เมนู|สูตร|เทคนิค|เคล็ดลับ|สัญญาณ|เหตุผล|ข้อดี|ข้อเสีย|สิ่ง|ไอเดีย|คำถาม)/u;
const MORE = /^อีก ?(?:[0-9๐-๙]|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่สิบ|ครึ่ง|หลาย)/u;
/** "ใช้ครีมนี้ | มาสองเดือนแล้ว": for how long. */
const HOW_LONG = /^มา(?:ได้|แล้ว|เกือบ|กว่า|เป็น)? ?(?:[0-9๐-๙]+|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่สิบ|หลาย|ครึ่ง)[0-9๐-๙ก-๛]{0,8}? ?(?:วัน|คืน|เดือน|ปี|ชั่วโมง|นาที|อาทิตย์|สัปดาห์)/u;
const EVERY = "ทุกวัน(?!นี้)|ทุกคืน|ทุกเช้า|ทุกเย็น|ทุกเดือน|ทุกปี|ทุกครั้ง|ทุกสัปดาห์|ทุกอาทิตย์";
const isCounted = (after: string) => COUNTED.test(after) && !/^[\u0E00-\u0E7F]{1,9}?ละ/u.test(after);
export const TIME = /^(?:สมัยก่อน|(?:เช้า|เย็น|บ่าย|ค่ำ)?วันนี้|วันก่อน|วันหนึ่ง|เมื่อวาน|เมื่อคืน|เมื่อเช้า|เมื่อก่อน|คืนนี้|คืนหนึ่ง|เช้านี้|เย็นนี้|พรุ่งนี้|สัปดาห์นี้|เดือนนี้|ปีนี้|ตอนนี้|ทุกวันนี้|เดือนที่แล้ว|ปีที่แล้ว|เดือนหน้า|ปีหน้า)/u;

/** "คืนแรก | ได้ยินเสียง…": a time that opens a text is over before what happened. */
const OPENING_TIME = /^(?:คืน|วัน|เช้า|เย็น|ปี|เดือน|สัปดาห์|อาทิตย์|ชั่วโมง|นาที)(?:แรก|นั้น|ต่อมา|สุดท้าย|ถัดมา)$/u;
/** A number after these names which one it is: "ห้อง 407", "ปี 2498", "อายุ 25". */
const NAMED_BY_NUMBER = /(?<!ตลอด|ทั้ง|ทุก|หลาย)(?:ห้อง|ข้อ|ตอน|ชั้น|ยุค|ทศวรรษ|หมายเลข|อายุ|วัย|เบอร์|ขั้น|บท|ภาค|เวอร์ชัน|รุ่น|อันดับ|วันที่|ที่|ปี|พ\.ศ\.|ค\.ศ\.|เวลา|สาย|ประตู|แถว|เลข|ซอย|หมู่|อาคาร|ตึก|โต๊ะ|ช่อง|เขต|พระราม|รหัส|กิโลเมตร|มาตรา|เดือน|ทาง|แผ่น|หน้า|โซน|กลุ่ม|ลำดับ|ครั้ง|โมง|เที่ยว|ขบวน|[A-Za-z]) ?$/u;
const LIST_NUMBER = new RegExp(`^(?:[${DIGIT}]{1,2}[.)](?![${DIGIT}])|[①-⑳]|[${DIGIT}]\\uFE0F?\\u20E3)`, "u");
/** "ชั้น 13 คืนนั้น", "ปี 2475 คนสมัยนั้น": the number belongs to the word before it and counts nothing. */
const NUMBERED = new RegExp(`(?:(?:(?<!(?:[${DIGIT}]|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|หลาย) ?)ชั้น|เบอร์|รุ่น|เลขที่|(?:ตัว|คน|วัน|ข้อ|อันดับ|ชั้น|รอบ|ครั้ง|ตอน|บท|ขั้น)ที่) ?[${DIGIT}]+|ห้อง ?[${DIGIT}]{3,}|(?:ปี|พ\\.?ศ\\.?|ค\\.?ศ\\.?) ?(?:19|20|24|25|๑๙|๒๐|๒๔|๒๕)[${DIGIT}]{2})$`, "u");

/** "เบาะแสที่ 1 | หน้าต่างเปิดอยู่": which one it is, then what it is. */
const ORDER = new RegExp(`(?<=[\\u0E00-\\u0E7F])(?<!วัน)ที่ ?[${DIGIT}]{1,2}$`, "u");

/** The amounts of a text that really count something. */
export function countedOnly(text: string, amounts: RegExpMatchArray[]): RegExpMatchArray[] {
  return amounts.filter((found) => {
    // "GPT-4 ตอนเดือนที่แล้ว", not "x2 เท่า".
    if (ENDS_IN_NAME.test(text.slice(0, found.index! + (found[0].startsWith("-") ? 1 : 0)))) return false;
    // "รัชดา 19 ห้อง 1 นอน" has one bedroom, not 19 rooms.
    if (/ห้อง$/u.test(found[0]) && new RegExp(`^ ?[${DIGIT}]+ ?(?:ห้อง)?(?:นอน|น้ำ)`, "u").test(text.slice(found.index! + found[0].length))) return false;
    const number = new RegExp(`^[${DIGIT}]+(?=\\s)`, "u").exec(found[0]);
    return !number || !NUMBERED.test(text.slice(0, found.index! + number[0].length));
  });
}

const DATE = new RegExp(`^[${DIGIT}]{1,2} ?(?:${MONTHS})`, "u");
const MONTH = new RegExp(`^(?:${MONTHS})`, "u");
const ENDS_MONTH = new RegExp(`(?:${MONTHS})(?:คม|พันธ์|ยน)?$`, "u");
const YEAR = new RegExp(`^(?:19|20|2[4-6])[${DIGIT}]{2}(?![${DIGIT},.:-])`, "u");
const AFTER_AMOUNT = /^(?:แรก|สุดท้าย|นี้|หน้า|ก่อน|ละ|ต่อ|กว่า|ขึ้นไป|ไทย|เต็ม|ครึ่ง|ติด)/u;

const ENGLISH_HANGS = /(?:^|\s)(?:a|an|the|of|to|in|on|at|for|from|by|with|and|or|but|nor|so|if|as|than|that|my|your|his|her|its|our|their|this|these|those|is|are|was|were|be|been|am|do|does|did|not|no|never|every|each|i|we|you|he|she|it|they|will|can|could|should|would|have|has|had|more|most|very|too|how|what|why|when|where|who|which|because|into|per|one)$/iu;
const ENGLISH_OPENS = /^(?:and|or|but|because|if|when|while|that|with|without|for|to|in|on|at|from|after|before|until|by|into|than|is|are|was|were|will|can|who|which|so|every|not|costs?)\s/iu;

type Words = { starts: Set<number>; whole: Array<{ start: number; end: number }> };

/** Numbers with what they count. "สองล้าน | ตอนอายุยี่สิบเจ็ด" is not two million episodes. */
function amountsIn(text: string): Array<{ start: number; end: number }> {
  return countedOnly(text, motionQuantities(text)).map((found) => {
    const start = found.index!;
    const end = start + found[0].length;
    const isTime = found[0].endsWith("ตอน") && /^(?:อายุ|ที่|นั้น|นี้|กลาง|เช้า|เย็น|ดึก|ตี|เริ่ม|สิ้น|[0-9๐-๙])/u.test(text.slice(end));
    // "5 กิโล|วัตต์"
    const unit = /กิโล$/u.test(found[0]) ? /^(?:วัตต์|ไบต์|แคลอรี่?|แคล)/u.exec(text.slice(end))?.[0].length ?? 0 : 0;
    return { start, end: isTime ? start + found[0].slice(0, -3).trimEnd().length : end + unit };
  });
}

const isInsideWord = (text: string, at: number) => {
  const run = /^[\u0E00-\u0E7F]*/u.exec(text.slice(at))![0];
  if (!run || !segmenter) return false;
  const before = /[\u0E00-\u0E7F]*$/u.exec(text.slice(0, at))![0];
  return ![...segmenter.segment(before + run)].some(({ index }) => index === before.length);
};

function wordsIn(text: string): Words {
  const starts = new Set<number>();
  // Latin letters and numbers stay whole, and end where Thai begins: the dictionary glues "ว่าAIจะ".
  for (const run of text.matchAll(/[\u0E00-\u0E7F]+|[^\s\u0E00-\u0E7F]+/gu)) {
    starts.add(run.index);
    if (!HAS_THAI.test(run[0])) continue;
    // The dictionary reads "แล้วกลับ" as "แล้วก|ลับ".
    if (segmenter) for (const { index } of segmenter.segment(run[0])) {
      starts.add(run.index + (run[0].slice(index - 5, index) === "แล้วก" ? index - 1 : index));
      // … and "มา|ยังไม่" as one word, "to".
      if (/มายัง$/u.test(run[0].slice(0, index)) && /^ไม่/u.test(run[0].slice(index))) starts.add(run.index + index - 3);
    }
  }
  const edges = new Set([0, ...starts, text.length]);
  for (const { index } of text.matchAll(/(?<=\S)\s/gu)) edges.add(index);
  starts.clear();
  for (const edge of mendWordEdges(text, [...edges].sort((a, b) => a - b))) if (edge < text.length && !/\s/u.test(text[edge])) starts.add(edge);
  const whole = [
    ...loanwordSpansForTerms(text, [...getActiveLoanwords(), ...getActiveCompounds(), ...WHOLE])
      .filter(({ start }) => starts.has(start)),
    ...compoundSpans(text, (at) => starts.has(at) || at === text.length || /\s/u.test(text[at])).map(([start, end]) => ({ start, end })),
    ...amountsIn(text),
  ];
  for (const span of whole) {
    for (let i = span.start + 1; i < span.end; i++) starts.delete(i);
    starts.add(span.start);
    if (span.end < text.length && !/\s/u.test(text[span.end])) starts.add(span.end);
  }
  return { starts, whole };
}

/** A new subject with its verb starts here. */
export const startsClause = (before: string, after: string) => (SOMEBODY.test(after) && !TAKES_PERSON.test(before))
  || (THING_CHANGES.test(after) && !MAKES_THING.test(before))
  || (NATURE.test(after) && !OF_NATURE.test(before));

const hangsAt = (last: string) => HANGS.has(last) && !CAN_REST.has(last);

/** A straight quote looks the same on both sides: the second of a pair closes. After a number it means inches. */
function isQuoted(text: string): boolean {
  let open = false;
  for (const { index } of text.matchAll(/"/gu)) if (open || !/[0-9๐-๙]/u.test(text[index - 1] ?? "")) open = !open;
  return open;
}

function costAt(text: string, i: number, { starts }: Words, amounts: ReadonlyMap<number, number>): BreakCost | null {
  const before = text.slice(0, i).trimEnd();
  const after = text.slice(i);
  const isSpaced = before.length < i;
  if (!before || !/^[\p{L}\p{N}฿$@#+“"'(\[]/u.test(after) || /^[\u0E31\u0E33-\u0E3A\u0E47-\u0E4E\u0E46]/u.test(after)) return null;
  const quoted = isQuoted(before);
  if (quoted && after.startsWith('"')) return null;
  if (!before.endsWith('"') || quoted ? /[“"'(\[]$/u.test(before) : !isSpaced) return null;
  if (before.endsWith('"') && (!CLOSES.test(after) || /^แล้ว[ก-ฮเ-ไ]/u.test(after))) return 1;
  if (LIST_NUMBER.test(after)) return 0;
  // "ก.พ.", "ตร.ม.": one short form.
  if (!isSpaced && /[ก-ฮ]\.$/u.test(before) && /^[ก-ฮ]{1,3}\./u.test(after)) return null;
  if (new RegExp(`(?:^|\\s)[${DIGIT}]{1,2}[.)]$`, "u").test(before)) return null;
  if (/[!?！？…。、]$/u.test(before)) return 0;
  if (isSpaced && opensShare(before, after)) return 0;
  // "แบ่ง 50% ปิดหนี้ | 30% เก็บ": where the shares of one sum are named, each stays with what it is for.
  const shared = isSpaced && /(?:%|เปอร์เซ็นต์)$/u.test(before) ? /\S+(?:\s*(?:%|เปอร์เซ็นต์))?$/u.exec(before)! : null;
  if (shared && /^[ก-๎]/u.test(after) && (opensShare(before.slice(0, shared.index), text.slice(shared.index))
    || isShare(/(?:\S+\s+)?\S+$/u.exec(before)![0]) && [...after.matchAll(/\s+(?=[0-9๐-๙])/gu)].some((gap) => opensShare(text.slice(0, i) + after.slice(0, gap.index), after.slice(gap.index! + gap[0].length))))) return 2;
  // The last word of the line, back to where it starts.
  let from = before.length - 1;
  while (from > 0 && !starts.has(from)) from--;
  const last = before.slice(from);
  const endsLatin = /[A-Za-z]$/u.test(before);
  const endsNumber = new RegExp(`[${DIGIT}]$`, "u").test(before);
  const isNumber = new RegExp(`^[฿$]?[${DIGIT}]`, "u").test(after);
  const isLatin = /^[A-Za-z@#]/u.test(after);

  // "เดือนละ | สามพัน", "3 วัน | 2 คืน": one amount.
  if (/ละ$/u.test(last) && STARTS_NUMBER.test(after)) return null;
  if (amounts.has(i) && [...amounts.values()].includes(before.length)) return null;

  // "เปิดทุกวัน|เสาร์" is not open every day.
  if (!isSpaced && /วัน$/u.test(before) && /^(?:จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์|เสาร์|อาทิตย์|หยุด)/u.test(after)) return null;

  if (!HAS_THAI.test(text)) {
    if (!isSpaced) return null;
    // "Gemini 3 Pro" is one name, and a good place starts before it.
    if (isNumber && /(?:^|\s)[A-Z][\w-]*$/u.test(before)) return null;
    if (endsNumber && /^[A-Z]/u.test(after) && /(?:^|\s)[A-Z][\w-]* [0-9.]+$/u.test(before)) return null;
    if (/^[A-Z][a-z]/u.test(after) && /(?:^|\s)[a-z]{3,}$/u.test(before) && !ENGLISH_HANGS.test(before)) return 2;
    if (endsNumber || (isNumber && ENGLISH_HANGS.test(before))) return endsNumber && ENGLISH_OPENS.test(after) ? 1 : 4;
    return ENGLISH_HANGS.test(before) ? 4 : ENGLISH_OPENS.test(after) ? 1 : /[,;:]$/u.test(before) ? 0 : 4;
  }
  if ((endsLatin || endsNumber) && isLatin) return null;
  const introduces = INTRODUCES.test(before) && starts.has(before.length - INTRODUCES.exec(before)![0].length);
  if (/^[พค]\.ศ\./u.test(after) && /ปี$/u.test(before)) return null;
  if (isNumber) {
    // "7 สิงหาคม 2568" is one date; "5 มกราคม 200 คนแรก" is not.
    if (ENDS_MONTH.test(before) && YEAR.test(after) && !COUNTED.test(after.slice(4).trimStart())) return null;
    // "ไม่ได้อะไรเลย | ผ่อน 10 ปี": the short word that opens a phrase stays with its number.
    if (/[^\s0-9๐-๙]\s+[\u0E00-\u0E7F]{2,8}\s$/u.test(text.slice(0, i)) && baseGraphemeCount(before.split(/\s/u).at(-1)!) <= 5) return null;
    if (endsLatin || endsNumber || NAMED_BY_NUMBER.test(before) || (DATE.test(after) && !isSpaced) || /(?:เริ่ม|ตั้งแต่|ภายใน|ถึง|เฉพาะ)$/u.test(before)) return null;
    const closing = new RegExp(`^[฿$]?[${DIGIT}][${DIGIT},.:-]*(?: ?[^\\s${DIGIT}]{1,12})?[?!]?$`, "u").test(after);
    if (HANGS.has(last) && !introduces) return CAN_REST.has(last) || /^(?:ลด|เพิ่ม|เก็บ|รับ|มี|ใช้)$/u.test(last) ? 2 : null;
    // "พัดลมธรรมดา 690 | ต่างกันยังไง": a price without its unit ends a line.
    const isUnit = closing && baseGraphemeCount(after.replace(new RegExp(`^[฿$]?[${DIGIT},.:-]+ ?`, "u"), "").replace(/(?:เมตร|กรัม|ลิตร|เปอร์เซ็นต์)$/u, "")) <= 7;
    if (amounts.has(i) || introduces || (isUnit && /[^\s0-9๐-๙,.:-]/u.test(after))) return 1;
    return isSpaced && new RegExp(`^[${DIGIT}]{1,2} ?[\\u0E00-\\u0E7F]`, "u").test(after) && !HANGS.has(last) ? 2 : null;
  }
  if (endsNumber) {
    const [, noun = "", digits = ""] = new RegExp(`(\\S*?) ?([${DIGIT}][${DIGIT},.:]*)$`, "u").exec(before) ?? [];
    const counted = COUNTED.exec(after)?.[0].length ?? 0;
    const isRoom = isSpaced && new RegExp(`^ห้อง ?[${DIGIT}]+ ?(?:ห้อง)?(?:นอน|น้ำ)`, "u").test(after);
    if (isRoom) return 0;
    // "บ้านสองชั้น 3 | ห้องนอน", "ห้อง 2 | เตียง": what the number counts.
    if (/^(?:ห้อง(?:นอน|น้ำ)|เตียง)/u.test(after)) return null;
    // "แถม 1 | เฉพาะ 50 คนแรก"
    if (isSpaced && /^เฉพาะ/u.test(after)) return 1;
    // "GPT-5 เมื่อวันที่ 7": the number is the end of a name.
    if (isSpaced && new RegExp(`[A-Za-z]-?${digits}$`, "u").test(before) && !CLOSES.test(after)) return 1;
    if (isSpaced && ORDER.test(before) && !MONTH.test(after) && !CLOSES.test(after) && (!counted || isInsideWord(text, i + counted) || NUMBERED.test(before))) return 2;
    if (MONTH.test(after) || (/^(?:นอน|น้ำ)/u.test(after) && /(?:ห้อง|นอน)$/u.test(noun)) || (isCounted(after) && !(isSpaced && NUMBERED.test(before)))) return null;
    // "3 วิธี", "5 ของที่ต้องมี": the number counts what follows.
    if (digits.length <= 2 && !NAMED_BY_NUMBER.test(noun)) return null;
    return CLOSES.test(after) ? null : isSpaced ? 0 : 2;
  }
  if (new RegExp(`^ที่ ?[${DIGIT}]`, "u").test(after)) return null;
  const nth = /^ที่(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)/u.exec(after)?.[0].length;
  if (nth && !COUNTED.test(after.slice(nth))) return null;
  if (NUMBER_WORD.test(last) && (isCounted(after) || /^(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|เอ็ด|ครึ่ง)/u.test(after))) return null;
  // "ครึ่ง|ทาง" is one thing, "ชั่วโมงครึ่ง" is over.
  if (last === "ครึ่ง" && !HALF_MORE.test(before)) return null;
  // "ไม่ได้สัก|ข้อ", "หาไม่|เจอ": the word before says nothing without the next one.
  if (last === "สัก" && !isSpaced && (isCounted(after) || /^(?:ครู่|พัก|นิด|หน่อย|ที)/u.test(after))) return null;
  if (!isSpaced && /(?<!หรือ|หรือว่า|รึ)ไม่$/u.test(before)) return null;
  // "ดังขึ้นมาจาก|ใต้แม่น้ำ": the dictionary reads มาจาก as one word.
  if (!isSpaced && /(?:มา|ไป|ออก|ขึ้น|ลง)จาก$/u.test(before)) return null;
  if (!isSpaced && BEFORE_USING.test(before) && DONE_WITH.test(after)) return 1;
  // "กลับไป | ทำงาน": where somebody goes and what for.
  if (WENT.test(before) && DOES.test(after)) return null;
  // Air has no colour: what follows is what the colour does.
  // "พอชนกับอากาศ | สีฟ้ากระจายตัว": the colour is no quality of the air, it does what follows.
  if (/^สี\S/u.test(after) && starts.has(COLOURLESS.exec(before)?.index ?? -1)) return 1;
  if (!isSpaced && /^สี(?:ขาว|ดำ|แดง|ฟ้า|เขียว|เหลือง|ชมพู|เทา|ครีม|น้ำ|ม่วง|ส้ม|ทอง|เงิน|เบจ|กรม|พาสเทล|สด|อ่อน|เข้ม)/u.test(after)) return null;
  if (!isSpaced && starts.has(COLOUR_ACTS.exec(before)?.index ?? -1)) return null;
  // "เหลือแต่สีส้ม": only, not "but".
  if (/^แต่(?!ละ|ยัง|ไม่|ก็|พอ|ถ้า)/u.test(after) && /(?:เหลือ|มี|เห็น|เอา)$/u.test(before) && !isSpaced) return null;
  if (/^จริง(?:ไหม|มั้ย|หรือ)/u.test(after)) return /(?:ดี|ได้|ไม่|ของ|มี|เป็น|อยู่)$/u.test(before) ? null : 1;
  if (/^ก่อน(?:หรือ|ถึง|ก็|แล้ว|ค่อย|เลย|นะ|ครับ|ค่ะ|คะ|เดี๋ยว|$)/u.test(after)) return null;
  if (last === "ก่อน" && /^(?:ถึง|ก็|แล้ว|ค่อย)/u.test(after)) return 1;
  // "จ่ายบ้าง | แล้วจ่ายที่ไหน": here it opens the next question.
  if (/^แล้ว/u.test(after) && /(?:บ้าง|ไหม|อะไร|ไหน|หรือยัง)$/u.test(before)) return 1;
  if (last === "แล้ว" && /(?:บ้าง|ไหม|อะไร|ไหน|หรือยัง)แล้ว$/u.test(before)) return null;
  if (/^ก็/u.test(after) && /(?:เท่าไหร่|เท่าไร|ไหน|ใคร|อะไร|ยังไง|อย่างไร|เมื่อไหร่)$/u.test(before)) return 1;
  if (SECOND_HALF.test(after) && FIRST_HALF.test(before)) return 2;
  if (/หมด$/u.test(before) && RUN_OUT.test(after)) return null;
  // "สั่งเพิ่ม | อีก 3 กระปุก"
  if (MORE.test(after)) return /(?:เหลือ|มี|ขาด|ต้อง|รอ|จะ|ไม่|ได้)$/u.test(before) ? 4 : 2;
  // "วิ่งไป | ครึ่งทาง": how far, how much.
  if (/^ครึ่ง[ก-ฮเ-ไ]/u.test(after) && !isSpaced && !/แล้ว$/u.test(before)) return null;
  if (HOW_LONG.test(after)) return HANGS.has(last) || DOES.test(last) || /^(?:ขับ|เลี้ยง|อยู่|คบ|ปวด|สะสม)$/u.test(last) ? null : 1;
  if (/^(?:เข้า|ลง|ขึ้น)$/u.test(last) && INTO.test(last + after)) return null;
  if (INTO.test(after) && !hangsAt(last) && !GOES.test(before)) return 2;
  if (CLOSES.test(after) || (isSpaced && /^(?:ๆ|ครับ|ค่ะ|คะ|นะ)/u.test(after))) return null;
  if (isLatin) return introduces ? 1 : isSpaced && after.startsWith("@") ? 2 : hangsAt(last) || TAKES_NAME.test(last) ? null : isSpaced ? 2 : 4;
  if (introduces) return 1;
  if (LIKE.test(before) && LIKE_WHOM.test(last + after)) return null;
  if (LIKE_WHOM.test(after) && LIKE.test(before + "อย่าง")) return 2;
  if (PRONOUN.test(last) && LIKE.test(before.slice(0, from)) && !isSpaced) return /^(?:นี่|เอง|ด้วย)/u.test(after) ? null : 2;
  const hangs = HANGS.has(last);
  if (hangsAt(last) && !(isSpaced && ENDS_THING.test(before))) return null;
  if (isSpaced) return hangs && !/ๆ$/u.test(before) ? 1 : 0;
  if (TIED.some(([first, second]) => first.test(before) && second.test(after))) return null;
  if (OWNED.test(before) && OWNER.test(after)) return null;
  if (LIES.test(after) && !HOLDS_VERB.test(before)) return 2;
  if (OPENS.test(after)) return 1;
  for (const [opens, unless] of OPENS_AFTER) if (opens.test(after)) return unless.test(before) ? null : 1;
  if (hangs && !PHRASE_OVER.test(before)) return null;
  if (NOT_RESULT.test(after)) return null;
  if (startsClause(before, after)) return 1;
  const end = before.length;
  if ([...amounts.values()].includes(end)) {
    return AFTER_AMOUNT.test(after) ? null : 1;
  }
  // "เปิดร้านมา | ยังไม่เคยขายหมด".
  if (/^ยังไม่/u.test(after) && /(?:มา|แล้ว|นาน)$/u.test(before)) return 1;
  if (amounts.has(i) && /แล้ว$/u.test(before)) return 2;
  // "ได้ยินเสียง | คนลากเก้าอี้": a sound, then who or what makes it.
  if (/(?:ยิน|มี)เสียง$/u.test(before) && /^(?:คน|เด็ก|ผู้|ใคร|หมา|แมว|เคาะ|เดิน|ร้อง|กรี๊ด|หัวเราะ|ฝีเท้า)/u.test(after)) return 2;
  // "พัสดุหาย | ทำยังไง": what happened first, then what to do.
  if (/(?<!แล้ว)หาย(?:ไป)?$/u.test(before) && AFTER_LOSS.test(after)) return 1;
  if (/^หาย/u.test(after) && AFTER_LOSS.test(after.slice(3))) return null;
  // "เปิดมา 12 ปี | วันนี้ขอปิด".
  if (/วันนี้$/u.test(before) && [...amounts.values()].includes(before.length - 6)) return 4;
  if (PHRASE_OVER.test(before) || TIME.exec(before)?.[0] === before) return 1;
  if (OPENING_TIME.test(before) && !/^(?:ของ|ที่|ใน|หลัง|ก่อน|แห่ง|นี้|นั้น|ๆ)/u.test(after)) return 1;
  // "ขัดทุกวัน | ปัญหาอาจอยู่ตรงนี้": when something happens goes with what happens.
  if (new RegExp(`(?:${EVERY}|พรุ่งนี้|วันนี้|คืนนี้|เช้านี้|เย็นนี้|เมื่อวาน|เมื่อคืน)$`, "u").test(before)) return 1;
  if (TIME.test(after) || new RegExp(`^(?:${EVERY})`, "u").test(after)) return /(?:สิ้น|ต้น|กลาง|ปลาย|ถึง|ของ|ก่อน|เช้า|เย็น|บ่าย|ค่ำ|เที่ยง)$/u.test(before) ? null : 2;
  if (PRONOUN.test(last)) return OWNED.test(before.slice(0, from)) && (HAPPENS.test(after) || DOES.test(after) || /^ขาย/u.test(after)) ? 2 : null;
  // "กระต่ายตัวหนึ่ง | ท้าเต่าวิ่งแข่ง": who it is about ends with one.
  if (/(?:ตัว|คน|ใบ|คัน|หลัง|แห่ง|เรื่อง|ร้าน|บ้าน|เมือง|วัน|คืน)หนึ่ง$/u.test(before) && !AFTER_AMOUNT.test(after)) return 2;
  // "ผ้าขนหนู | ผืนเดิมกี่วัน": which one it is.
  if (WHICH_ONE.test(after) && !hangs) return 2;
  // "กรมชลประทาน | แจ้งปล่อยน้ำ": who it is, then the news.
  if (/^(?:แจ้ง|ประกาศ)(?:ปล่อย|ปิด|เปิด|เตือน|งด|เลื่อน|หยุด|ขึ้น|ลด|ยกเลิก)/u.test(after) && !hangs) return 2;
  if (OF_WHOM.test(before) && (/^ไม่/u.test(after) || HAPPENS.test(after) || DOES.test(after))) return null;
  if (/^ไม่/u.test(after) || (HAPPENS.test(after) && !HOLDS_VERB.test(before))) return 2;
  if (DOES.test(after) && WHO.test(before) && !HOLDS_VERB.test(before)) return 2;
  if (/อายุ ?[0-9๐-๙ก-๛]{0,8}$/u.test(before) && NUMBER_WORD.test(last) && !/^(?:ต้น|กว่า|ปลาย|ขึ้น)/u.test(after)) return 1;
  if (/(?:แบบ|ขนาด|อย่าง)(?:นี้|นั้น)$/u.test(before)) return 1;
  // "กระจาย|ตัว", "เตรียม|ตัว": one verb. "ตัวนี้", "ตัวที่…" name one of several.
  if (/^ตัว(?!นี้|นั้น|ไหน|ละ|เอง|แรก|ที่|เดียว|เลือก|อย่าง|แทน|จริง|ผู้|เมีย)/u.test(after)) return null;
  return WHICH_NUMBER.test(after) ? null : 4;
}

const remembered = new Map<string, PhraseBreak[]>();

/** Every place where a line of `text` may end, with how well it fits there. */
export function phraseBreaks(text: string): PhraseBreak[] {
  const known = remembered.get(text);
  if (known) return known;
  const words = wordsIn(text);
  const amounts = new Map(amountsIn(text).map(({ start, end }) => [start, end]));
  const breaks: PhraseBreak[] = [];
  for (const index of [...words.starts].sort((a, b) => a - b)) {
    if (index <= 0 || index >= text.length) continue;
    const cost = costAt(text, index, words, amounts);
    if (cost === null) continue;
    // "แต่ | ลูกค้ายังกลับมา": a short subject stays with what it does.
    const from = breaks.findLast((place) => place.cost <= 1 && place.index !== TIME.exec(text)?.[0].length)?.index ?? (/^(?:แต่|และ|เพราะ|ถ้า|หาก)/u.test(text) ? 0 : index);
    const subject = text.slice(from, index);
    const isShortSubject = cost === 2 && !INTO.test(text.slice(index)) && from < index && baseGraphemeCount(subject) < 10
      && !/^(?:\S{1,8}ละ|ทุก|ใน|ที่|จาก|ตั้งแต่|ตอน|ก่อน|หลัง|วัน|คืน|เดือน|ปี|เมื่อ|[0-9๐-๙])/u.test(subject);
    breaks.push({ index, cost: isShortSubject ? UNKNOWN_BREAK : cost });
  }
  // The painters ask for the same few texts in every frame.
  if (remembered.size > 400) remembered.clear();
  remembered.set(text, breaks);
  return breaks;
}

/** A run this long without a place to break has to be cut between two of its words. */
const LONGEST_RUN = 18;
const LINE_COST: Record<BreakCost, number> = { 0: 0, 1: 0.05, 2: 0.15, 4: 0.5 };
/** Costs from here on part words that may belong together. */
export const LAST_RESORT = 1.5;

export type LineCut = Readonly<{ index: number; cost: number }>;
// The cards ask for the same texts in every size of every frame. Shared, so nobody may change a list.
const rememberedCuts = new Map<string, readonly LineCut[]>();

/** Where a card may start a new line, from 0 (between phrases) to `LAST_RESORT` and more (between words that belong together). */
export function lineCuts(text: string): readonly LineCut[] {
  const known = rememberedCuts.get(text);
  if (known) return known;
  if (rememberedCuts.size > 400) rememberedCuts.clear();
  const cuts = Object.freeze(cutsOf(text));
  rememberedCuts.set(text, cuts);
  return cuts;
}

/** One short word is no line of its own: "ปีนี้ | ร้านเราขาย…", "ถ้าดื่ม | วันละ 2 แก้ว", "ปีละ | 6,570 บาท". */
function isStub(text: string, index: number): boolean {
  const before = text.slice(0, index).trimEnd();
  return (before.length === index && TIME.exec(before)?.[0] === before)
    || (before.length === index && /^\S{2,7}ละ(?:\s|$)/u.test(text.slice(index)) && baseGraphemeCount(/\S*$/u.exec(before)![0]) < 6)
    || (/^[\u0E00-\u0E7F]{2,7}ละ$/u.test(before) && new RegExp(`^[${DIGIT}]`, "u").test(text.slice(index)));
}

function cutsOf(text: string): LineCut[] {
  const amounts = amountsIn(text);
  const { starts } = wordsIn(text);
  const words = [...starts, text.length].sort((a, b) => a - b);
  // A short word after an uncertain cut is often the second half of a compound.
  const isShort = (index: number) => baseGraphemeCount(text.slice(index, words.find((start) => start > index)).trim()) < 5;
  const cuts: LineCut[] = phraseBreaks(text).map(({ index, cost }) => ({ index, cost: cost === UNKNOWN_BREAK && isShort(index) ? 0.8
    : isStub(text, index) ? 0.6
    // A new sentence is as good a place as a space.
    : cost === 1 && startsClause(text.slice(0, index).trimEnd(), text.slice(index)) ? 0 : LINE_COST[cost] }));
  // "เหมาะ | กับการพกพา" is one phrase, and still reads well on two lines.
  for (const index of starts) {
    if (index && /^กับ\S/u.test(text.slice(index)) && !/(?:กับ|\s)$/u.test(text.slice(0, index)) && !cuts.some((cut) => cut.index === index)
      && !amounts.some(({ start, end }) => index > start && index < end)) cuts.push({ index, cost: 0.4 });
  }
  // "กดลิ้งหน้าไบโอ | ได้เลย" has no better place.
  for (const { index } of text.matchAll(/(?<=[\u0E00-\u0E7F]{8})ได้เลย/gu)) if (starts.has(index) && !cuts.some((cut) => cut.index === index)) cuts.push({ index, cost: 0.4 });
  cuts.sort((a, b) => a.index - b.index);
  const edges = [0, ...cuts.map(({ index }) => index), text.length];
  for (let k = 1; k < edges.length; k++) {
    const [from, to] = [edges[k - 1], edges[k]];
    if (baseGraphemeCount(text.slice(from, to)) <= LONGEST_RUN) continue;
    for (const index of starts) {
      if (index <= from || index >= to || amounts.some(({ start, end }) => index > start && index < end)) continue;
      if (/(?:[0-9๐-๙] ?|กด|แอด|ไร้|เมล็ด)$/u.test(text.slice(0, index)) || TIED.some(([first, second]) => first.test(text.slice(0, index)) && second.test(text.slice(index)))) continue;
      if (/^[\p{L}\p{N}฿$@#(“"]/u.test(text.slice(index)) && !/^(?:ๆ|[\u0E30-\u0E3A\u0E45-\u0E4E])/u.test(text.slice(index))) {
        // "จากบท|แรก": worst of all before a word that ends a phrase.
        cuts.push({ index, cost: LAST_RESORT + (CLOSES.test(text.slice(index)) ? 0.3 : 0) });
      }
    }
  }
  return cuts.sort((a, b) => a.index - b.index);
}

/** "ก่อนใช้แอป … | เงินหายเดือนละสามพัน": what is said about the time or the condition it opens with. */
export const hasMainClause = (text: string): boolean => mainClauseOf(text) > 0;

/** Where that starts, or -1. "ถ้าเปิดร้านมาปีหนึ่งแล้ว | ยอดขายไม่ขยับ" is still the condition. */
export function mainClauseOf(text: string): number {
  const isCondition = /^(?:ถ้า|หาก)/u.test(text);
  return phraseBreaks(text).find(({ index, cost }) => {
    const [before, after] = [text.slice(0, index).trimEnd(), text.slice(index)];
    return cost <= 1 && !(isCondition && /(?:แล้ว|และ|แต่)$/u.test(before)) && (startsClause(before, after) || /^(?:อย่า(?!ง)|ห้าม|ต้อง|ควร)/u.test(after));
  })?.index ?? -1;
}
