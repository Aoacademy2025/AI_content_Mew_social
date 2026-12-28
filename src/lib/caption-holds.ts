import { baseGraphemeCount } from "./card-line-budget";
import { isFirstLookText } from "./look";
import { phraseBreaks } from "./phrase-breaks";
import { compoundSpans } from "./thai-word-pieces";

/**
 * Places in a text where no caption may end: inside a number and what it counts (3 กระปุก),
 * a date (31 ธันวาคม 2569), a name after its kind (เกาะพะงัน), and between the number of a
 * list and its point (2. ไฟฉาย).
 */

export type ListMark = {
  /** Where the caption of this point starts, and where its number ends. */
  start: number;
  end: number;
};
/** `until`: the end of the first word of the point, which never leaves its number. */
export type HeldPoint = ListMark & { until: number };

export type CaptionHolds = {
  /** No caption edge at these positions. */
  edges: ReadonlySet<number>;
  points: readonly HeldPoint[];
};

const NONE: CaptionHolds = { edges: new Set(), points: [] };
const DIGIT = "[0-9๐-๙]";
const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";
const SPOKEN = ["", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า", "สิบ"];
const SPOKEN_NUMBER = "(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|เอ็ด|ยี่|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน)+";

const longestFirst = (words: string) => words.split(" ").sort((a, b) => b.length - a.length).join("|");
/** What is counted, right after its number. */
const COUNTED = longestFirst(
  "มิล(?!ค์) เดซิเบล กระถาง ลูกบาศก์เมตรต่อวินาที ลูกบาศก์เมตร หลัก ล้อ ปี เดือน สัปดาห์ อาทิตย์ วัน คืน ชั่วโมง ชม นาที วินาที วิ บาท สตางค์ ดอลลาร์ เหรียญ เยน วอน ยูโร หยวน ล้าน แสน หมื่น พัน ร้อย เปอร์เซ็นต์ เปอร์เซนต์ เท่า "
  + "กระปุก ขวด ซอง แพ็ก แพ็ค แพค กล่อง ลัง ถุง แก้ว จาน(?!เบรก|หมุน|ดาวเทียม) ชาม ถ้วย ชิ้น อัน คน ท่าน ราย คู่ หลอด แท่ง แผ่น เม็ด แคปซูล กระป๋อง โหล ห่อ มัด ม้วน ก้อน แผง หยด คัน ลำ เรือน เส้น ผืน ใบ ดอก ฟอง ซีก กลีบ ช้อน ช้อนโต๊ะ ช้อนชา ทัพพี "
  + "รายการ ท่า มื้อ หัวข้อ ฉาก บริษัท ร้าน สาขา แห่ง เมนู สูตร วิธี ข้อ ขั้น ขั้นตอน สเต็ป อย่าง เรื่อง สิ่ง จุด เหตุผล สาเหตุ เทคนิค เคล็ดลับ ทริค ครั้ง รอบ หน ประเทศ จังหวัด หมู่บ้าน เล่ม ฉบับ คำ ประโยค บรรทัด ตัวอักษร คลิป โพสต์ ออเดอร์ คำสั่งซื้อ โปรเจกต์ "
  + "คะแนน ดาว แต้ม วิว ไลก์ กรัม กก กิโล กิโลกรัม มิลลิกรัม ขีด ตัน ปอนด์ ลิตร มิลลิลิตร มล ซีซี ออนซ์ เมตร เซนติเมตร เซน เซนต์ ซม มิลลิเมตร กิโลเมตร กม ฟุต นิ้ว ไมล์ ไร่ ตารางวา ตารางเมตร ตร\\.ม\\. ตร\\.ว\\. องศา แคลอรี แคลอรี่ วัตต์ โวลต์ แอมป์ หน่วย ยูนิต พิกเซล เฟรม",
);
/** These also open a sentence part ("ราคา 590 ขนาดเล็ก", "iPhone 15 สีดำ"), so only after a small number of its own. */
const OFTEN_COUNTED = longestFirst(
  "ตัว ชุด เซต เซ็ต เครื่อง หลัง สาย ต้น ลูก กอง กำ หยิบ รุ่น แบบ สี ไซซ์ ไซส์ ขนาด กลิ่น รส แบรนด์ ยี่ห้อ ภาษา เมือง ห้อง ชั้น ตึก อาคาร หน้า บท ตอน ภาพ รูป เพลง เกม แอป เว็บ ไฟล์ โฟลเดอร์ ช่อง เพจ บัญชี งาน "
  + "ลูกค้า คนไข้ นักเรียน นักศึกษา พนักงาน ผู้ใช้ ผู้ติดตาม ครอบครัว ทีม กลุ่ม ที่นั่ง ระดับ เลเวล เสียง แชร์ คอมเมนต์",
);
const ENGLISH_MANY = "hundred|thousand|million|billion|trillion";
const ENGLISH_UNITS = `(?:baht|dollars?|percent|seconds?|minutes?|hours?|days?|weeks?|months?|years?|people|times|pieces|items|steps|tips|ways|reasons|things|${ENGLISH_MANY})(?![A-Za-z])`;
const MONTH = "มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม|มกรา|กุมภา|มีนา|เมษา|พฤษภา|มิถุนา|กรกฎา|สิงหา|กันยา|ตุลา|พฤศจิกา|ธันวา|ม\\.ค\\.?|ก\\.พ\\.?|มี\\.ค\\.?|เม\\.ย\\.?|พ\\.ค\\.?|มิ\\.ย\\.?|ก\\.ค\\.?|ส\\.ค\\.?|ก\\.ย\\.?|ต\\.ค\\.?|พ\\.ย\\.?|ธ\\.ค\\.?"
  + "|(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)(?![a-z])";
const WEEKDAY = "จันทร์|อังคาร|พุธ|พฤหัสบดี|พฤหัส|ศุกร์|เสาร์|อาทิตย์";
const GAP = "[^\\S\\r\\n]*";
const ERA = `(?:(?:พ\\.?ศ\\.?|ค\\.?ศ\\.?)${GAP})?`;
const NUMBER = `${DIGIT}+(?:[,.:/-]${DIGIT}+)*`;
const NOT_IN_NUMBER = `(?<!${DIGIT}|[.,])`;
/** These always read as one value. The last word they touch is taken whole. */
const VALUES = [
  // "ปี 2498 ชามละ 20 บาท": a year counts no bowls, and neither does "ชามละ".
  `(?<!(?:ปี|ศ\\.?|รุ่น|เบอร์|เวอร์ชัน|ห้อง|ชั้น)${GAP})${NOT_IN_NUMBER}${NUMBER}\\+?${GAP}(?:${COUNTED})(?!${GAP}ละ)`,
  `(?<![A-Za-z]${GAP}|(?:รุ่น|ขนาด|ปี|อายุ|ราคา|เหลือ|เบอร์|ไซซ์|ไซส์|เวอร์ชัน|อันดับ|ชั้น|ห้อง)${GAP}|${DIGIT}|[.,])${DIGIT}{1,3}(?:,${DIGIT}{3})*\\+?${GAP}(?:${OFTEN_COUNTED})`,
  `(?:(?<![ก-๙])|(?<=ทั้ง|อีก|แค่|เพียง|เหลือ|ครบ|มี|เอา|ใน|สัก))${SPOKEN_NUMBER}(?:${COUNTED}|${OFTEN_COUNTED})`,
  // "081-234-5678 ได้เลย".
  `(?<!${DIGIT})0${DIGIT}{1,2}[- ]?${DIGIT}{3,4}[- ]?${DIGIT}{3,4}(?!${DIGIT})`,
  // "5 hours", "1 million tokens".
  `${NOT_IN_NUMBER}${NUMBER}${GAP}${ENGLISH_UNITS}`,
  `${NOT_IN_NUMBER}${NUMBER}${GAP}(?:${ENGLISH_MANY})(?:${GAP}[a-z]+)?(?![a-z])`,
  // "16% ต่อปี", "300 บาทต่อคน".
  `${NOT_IN_NUMBER}${NUMBER}${GAP}(?:(?:%|บาท)${GAP}|[ก-๙]{2,8})?ต่อ${GAP}(?:ปี|เดือน|สัปดาห์|วัน|คืน|ชั่วโมง|นาที|คน|ครั้ง|ชิ้น|กล่อง|ขวด|ท่าน|หน่วย|ตัว|ห้อง|ลิตร|กิโล)`,
  // "ม. 1", "ป.6/2".
  `(?<![ก-๙.])(?:ม|ป|อ|ปวช|ปวส)\\.${GAP}[1-6](?:/${DIGIT}{1,2})?(?!${DIGIT}|[.,])`,
  `ปี(?:การศึกษา|งบประมาณ|ภาษี)${GAP}${DIGIT}{2,4}(?!${DIGIT})`,
  // "สามพันกว่าบาท", "300 กว่าคน".
  `(?:(?<![ก-๙])|(?<=ทั้ง|ตั้ง|อีก|แค่|เพียง|เหลือ|มี|เอา|ใน))${SPOKEN_NUMBER}(?:กว่า|เศษ)(?:${COUNTED})`,
  `${NOT_IN_NUMBER}${NUMBER}${GAP}กว่า${GAP}(?:${COUNTED})`,
  `เหลือ(?:แค่|เพียง|อีก)?${GAP}[1-3]?${DIGIT}${GAP}(?:${OFTEN_COUNTED})(?!นี้)`,
  // "ไซซ์ XL", "เกรด A".
  `(?:ไซซ์|ไซส์|รุ่น|เกรด|วิตามิน|แบบ|กรุ๊ป|ทีม)${GAP}[A-Za-z0-9][A-Za-z0-9+/-]{0,11}(?![A-Za-z0-9])`,
  `${NOT_IN_NUMBER}${NUMBER}${GAP}(?:GB|TB|MB|KB|kg|km|cm|mm|ml|cc|mg|mAh|kWh|Wh|kW|Hz|GHz|MHz|fps|bpm|rpm|mph|Mbps|Gbps|MP|px|inch|in|ft|sqm|oz|lbs?|k?cal|BTU|pcs|K|W|V|A|L|g|x)(?![A-Za-z])`,
  `${NOT_IN_NUMBER}${DIGIT}{1,2}[.:]${DIGIT}{2}${GAP}(?:น\\.|นาฬิกา|a\\.?m|p\\.?m)`,
  `(?:บ่าย${GAP})?(?:${NOT_IN_NUMBER}${DIGIT}{1,2}|${SPOKEN_NUMBER})${GAP}(?:โมง|ทุ่ม)(?:${GAP}(?:ครึ่ง|ตรง|เช้า|เย็น))?`,
  `(?:ตี|บ่าย)${GAP}(?:[1-5](?!${DIGIT})|หนึ่ง|สอง|สาม|สี่|ห้า)(?:${GAP}ครึ่ง)?`,
  // "iPhone 17", "SPF 50", but not "Shopee 500 บาท".
  `(?<![A-Za-z])[A-Za-z][A-Za-z.&+-]+${GAP}${DIGIT}{1,4}(?![,.:/-]?${DIGIT})(?!${GAP}(?:%|${COUNTED}|${ENGLISH_UNITS}))`,
  `(?:วัน(?:${WEEKDAY})?ที่${GAP})?${NOT_IN_NUMBER}${DIGIT}{1,2}(?:${GAP}[-–]${GAP}${DIGIT}{1,2})?${GAP}(?:${MONTH})(?:${GAP}${ERA}${DIGIT}{2,4}(?!${DIGIT}))?`,
  `(?:เดือน${GAP})?(?:${MONTH})(?:${GAP}${ERA}${DIGIT}{4}(?!${DIGIT}))?`,
  `(?:${MONTH})${GAP}${DIGIT}{1,2}(?!${DIGIT}|[.:])`,
  `วัน(?:${WEEKDAY})(?:${GAP}ที่${GAP}${DIGIT}{1,2})?`,
  `(?:ปี|ปีที่|พ\\.ศ\\.|ค\\.ศ\\.)${GAP}${ERA}${DIGIT}{2,4}(?!${DIGIT})`,
  "สี(?:ฟ้า|แดง|ส้ม|เขียว|ดำ|ขาว|เหลือง|ชมพู|ม่วง|น้ำตาล|น้ำเงิน|เทา|ทอง|เงิน|ครีม|เบจ|นู้ด|พาสเทล)",
  // "ปีที่สอง", "ครั้งที่ 3", "วันที่ 12.12".
  `(?:ปี|วัน|เดือน|สัปดาห์|ครั้ง|คน|รอบ|ตัว|ชิ้น|ข้อ|ขั้น|ขั้นตอน|จุด|อัน|แห่ง|ร้าน|บท|ตอน|ชั้น|รุ่น|อย่าง|เรื่อง|วิธี|อันดับ|หน้า)ที่${GAP}(?:${NUMBER}|${SPOKEN_NUMBER})`,
  `(?:อันดับ|เบอร์|เวอร์ชัน|เวอร์ชั่น|รุ่น|ชั้น|ห้อง|ข้อ|บท|หน้า|ขั้น|สเต็ป|ไซซ์|ไซส์|อายุ|เลขที่|ซอย|ประตู|โซน|สาย|ตอน|ep\\.?|step|no\\.?|day|version|part|level)${GAP}#?${NUMBER}`,
].map((source) => new RegExp(source, "giu"));
/** "Glow Lab", "Google Maps": a name in a Thai sentence. */
const LATIN_NAME = /(?<=[ก-๙][^\S\r\n]*)[A-Z][A-Za-z'’&.-]*(?:[^\S\r\n]+[A-Z][A-Za-z0-9'’&-]*){1,2}(?=[^\S\r\n]*(?:[ก-๙]|$))/gmu;
/** A kind and its name (เกาะพะงัน, ภาษาอังกฤษ): only where no other sentence word follows. */
const PLACE = new RegExp("(?:ภาษา|ประเทศ|โรงเรียน|โรงพยาบาล|มหาวิทยาลัย|สถานี|เกาะ|จังหวัด|อำเภอ|ตำบล|ถนน|ซอย|ดอย|หาด|อุทยาน|น้ำตก|สะพาน|แขวง|เขต|วัด|อ่าว|แหลม)(?=[ก-ฮเ-ไ])(?!ที่|นี้|นั้น|นี่|ใน|มี|กับ|และ|หรือ|ของ|เป็น|จะ|ก็|แล้ว|ไหน|ใหญ่|เล็ก|สวย|เดียว|อื่น|ใกล้|ไกล|ดัง|ให้|ได้|ไป|มา|ไม่|อยู่|เลย|จาก|ทุก|แรก|ด้วย|ว่า|กัน|แต่|เพราะ|ติด|ส่วน|ห่าง)", "gu");

const KIND = "ข้อที่|ข้อ|ขั้นตอนที่|ขั้นตอน|ขั้นที่|ขั้น|สเต็ปที่|สเต็ป|สเตป|วิธีที่|วิธี|อย่างที่|เรื่องที่|จุดที่|อันดับที่|อันดับ|เหตุผลที่|เหตุผลข้อที่|เหตุผลข้อ|สาเหตุที่|เทคนิคที่|เคล็ดลับที่|ทริคที่|สิ่งที่|step|tip|no\\.|number|rule|day";
const spokenOnly = SPOKEN.slice(1).join("|");
/** "ข้อ 1", "ขั้นที่ 2", "Step 3:", "ข้อสอง". */
const NAMED = new RegExp(`(${KIND})${GAP}(?:#?(${DIGIT}{1,2})(?![0-9๐-๙]|[.:,/-]${DIGIT})|(${spokenOnly})(?!${spokenOnly}|ร้อย|พัน|หมื่น|แสน|ล้าน))(?:[.):]+|${GAP}[-–:](?=\\s))?`, "giu");
/** "ข้อแรก", "อย่างแรก", "ข้อสุดท้าย". */
const NAMED_END = /(?:ข้อ|ขั้นตอน|ขั้น|สเต็ป|วิธี|อย่าง|เรื่อง|จุด|เหตุผล|เคล็ดลับ|เทคนิค|สิ่ง)(?:แรก|สุดท้าย)(?!ๆ|\s*ๆ)[:]?/gu;
/** "1.", "2)", "(3)", "#4", "5️⃣". */
const PLAIN = new RegExp(`\\((${DIGIT}{1,2})\\)|#(${DIGIT}{1,2})(?![0-9๐-๙]|[.,]${DIGIT})[.):]?|(?<![0-9A-Za-z๐-๙.,:/+#$฿-]|[ก-๙]\\.|เวลา${GAP}|ราคา${GAP})(?:([0-9])\\uFE0F?\\u20E3|(${DIGIT}{1,2})${GAP}[.)](?!${DIGIT}|${GAP}[ก-ฮ]\\.))`, "gu");
/** "1 น้ำดื่ม 2 ไฟฉาย 3 ถ่าน", "หนึ่ง จดรายจ่าย สอง แยกบัญชี": only as a run that counts up. */
const BARE = new RegExp(`(?<=^|\\s)(?:(${DIGIT}{1,2})|(${spokenOnly}))(?=[^\\S\\r\\n]+[A-Za-zก-ฮเ-ไ])`, "gu");
const ORDER = /(?<=^|[.!?\n]\s*)(first|second|third|fourth|fifth|sixth|seventh|finally|lastly)(?:,|:)?(?=\s)/giu;
/** A bullet belongs to what follows it. A tick can also close a line (ส่งฟรี ✅), so it must open the text or a line. */
const BULLET = /(?<=^|\s)(?:[•●○▪▫◦‣▸►➤🔸🔹🔶🔷◆◇■□👉]|(?=[-–—*✅☑✔✓📌⭐🔥])(?<=(?:^|\n)[^\S\n]*)[-–—*✅☑✔✓📌⭐🔥])\uFE0F?(?=\s*[\p{L}\p{N}])/gu;
const TICK = /[✅☑✔✓📌⭐🔥]\uFE0F?(?=\s*[\p{L}\p{N}])/gu;
const COUNTS = new RegExp(`^${GAP}(?:${COUNTED}|${OFTEN_COUNTED})(?![ะ-ฺ็-๎])`, "u");
const LEANS_ON = /(?:ใน|ตาม|จาก|ของ|ดู|กับ|และ|หรือ|ที่|ถึง|ทำ|คือ|เป็น|ได้|แก้|ข้าม|ย้อน|อ่าน)\s*$/u;

/** "ใน 6 ขั้น 1) ทำ…": six steps, and then the first of them. "ข้อ 1 ข้อ 2" counts none. */
const COUNTED_KIND = new RegExp(`(?<!${DIGIT}|[.,:/#]|(?:${KIND})${GAP}#?)${DIGIT}{1,2}${GAP}$`, "iu");
/** "ถ้าทำข้อ 1 แล้ว" speaks about a point. */
const ABOUT_POINT = /(?:ใน|ตาม|จาก|ของ|ดู|กับ|ทำ|แก้|ข้าม|ย้อน|อ่าน|ที่|ถึง)$/u;
/** "ฉลากเบอร์ 5 เสียงเงียบ": the number belongs to its label and counts nothing. */
const LABELLED = new RegExp(`(?:สาย|เบอร์|รุ่น|เวอร์ชัน|เวอร์ชั่น|ไซซ์|ไซส์|อันดับ|ห้อง|ชั้น|ข้อ|หน้า|บท|ตอน|ระดับ|เลเวล)${GAP}$`, "u");
const LABEL_COUNTS_NO = new RegExp(`(?:${OFTEN_COUNTED}|เที่ยว|รอบ)$`, "u");
/** "199 วันนี้": the price of today, not 199 days. */
const TODAY = /^(?:วัน|คืน|เดือน|ปี|สัปดาห์|อาทิตย์)(?:นี้|หน้า|ที่แล้ว)/u;

/** "7 ใน 10 คน", "หนึ่งในสาม": both numbers are one amount. */
const SHARE = new RegExp(`(?:${NOT_IN_NUMBER}${NUMBER}${GAP}(?:ใน|จาก|ต่อ)${GAP}${NUMBER}(?![,.:/-]?${DIGIT})|(?<![ก-๙])${SPOKEN_NUMBER}ใน${SPOKEN_NUMBER})(?:${GAP}(?:${COUNTED}))?`, "gu");
/** Rooms are counted by what is done in them: "ห้อง 1 นอน", "2 นอน 1 น้ำ". */
const ROOMS = new RegExp(`(?:ห้อง${GAP})?${NOT_IN_NUMBER}[1-9๑-๙]${GAP}(?:นอน|น้ำ)(?=$|[^ก-๙]|[1-9๑-๙])`, "gu");
/** "เบาะแสที่ 1", "ภาพที่ 3": which one it is. */
const ORDINAL = new RegExp(`ที่${GAP}(${DIGIT}{1,3})(?![,.:/-]?${DIGIT}|${GAP}%)`, "gu");
/** "ท่าที่สอง", "ปีสอง", "ชั้นสาม". */
const ORDINAL_SPOKEN = new RegExp(`(?:ที่|ปี|ชั้น|รุ่น|อนุบาล|ประถม|มัธยม|ม\\.|ป\\.)${SPOKEN_NUMBER}(?!${SPOKEN_NUMBER}|${COUNTED}|${OFTEN_COUNTED})`, "gu");
/** "กางเกงยีนส์หนึ่งตัว", but "บ้านหลังหนึ่ง คน…" and "ท่าที่สอง คน…" have their word already. */
const SPOKEN_COUNT = new RegExp(`(?<=[ก-๎])(?<!${COUNTED}|${OFTEN_COUNTED}|ที่|${SPOKEN_NUMBER})${SPOKEN_NUMBER}(?:${COUNTED}|${OFTEN_COUNTED})(?!${GAP}ละ)`, "gu");
/** "350 มก. ต่อวัน". */
const SHORT_UNITS = new RegExp(`${NOT_IN_NUMBER}${NUMBER}${GAP}(?:ชม|มก|กก|ซม|กม|มม|มล|ตร\\.?ม|ตร\\.?ว)(?:\\.|(?![ก-๙]))(?:${GAP}ต่อ${GAP}(?:ปี|เดือน|สัปดาห์|วัน|คืน|ชั่วโมง|นาที|คน|ครั้ง))?`, "gu");
/** A name on LINE or another app is read in one go, with the app before it. */
const ACCOUNT = /@[A-Za-z0-9._-]+/gu;
const ACCOUNT_ON = /(?:[A-Za-z]{1,20}|ไลน์|ไอจี|เพจ|เฟซ|เฟส)[^\S\r\n]{0,3}(?:[:：][^\S\r\n]{0,3})?$/u;

/** These turn what follows into its opposite, so a caption without them says the wrong thing: "หยุด | ซื้อ 3 วัน". */
const TURNS = /^(?:ยังไม่|ไม่(?!้)|อย่า(?!ง)|ห้าม|หยุด|เลิก|งด(?!งาม)|ปิด(?!เทอม|ท้าย|ฉาก|การขาย|ดีล|จ๊อบ|จ็อบ|ยอด|เกม|ผ่าน)|แทนที่จะ|แทนที่)/u;
const TURNS_ENGLISH = /(?<![A-Za-z'’])(?:stop|don['’]?t|doesn['’]?t|didn['’]?t|won['’]?t|can['’]?t|cannot|isn['’]?t|aren['’]?t|wasn['’]?t|shouldn['’]?t|not|never|no|without)[^\S\r\n]+(?=[A-Za-z])/giu;
/** Here the word names a thing or closes a thought, and turns nothing: "วันหยุด", "ใช่หรือไม่". */
const TURNS_NOTHING = /(?:วัน|หรือ|ฝา|เปิด|จุด|เรื่อย|กล้องวงจร)$/u;
/** Who does not, or a joining word: "ไม่" does not belong to these. */
const NO_VERB = /(?:ที่|ใคร|แบบ|มัน|เขา|เธอ|เรา|ผม|ฉัน|หนู|คุณ|คน|พี่|น้อง|แม่|พ่อ|ก็|แต่|ถ้า|จะ|คือ|เลย|แล้ว|และ|หรือ|เพราะ|ว่า|ยัง|ซึ่ง|ให้|จน|เพื่อ|วันนี้|ตอนนี้)$/u;
/** What a turned verb does not reach across. */
const NEW_THOUGHT = /^(?:เพราะ|แต่(?!ละ|ง)|และ|หรือ|ถ้า|เมื่อ|แล้ว|ก็|จึง|เลย|จน|ครับ|ค่ะ|คะ|นะ|จ้า|ว่า|อีก|ที่|ซึ่ง|เพื่อ|ตอน|ไหม|มั้ย)/u;
/** As much as a turned verb and its object may hold on one caption, and where one word at a time was asked for. */
const TURNED_WIDTH = 16;
export const TURNED_WIDTH_OF_ONE = 9;
/** The next line of the same text stands right below, so a line break only keeps the word with its verb. */
export const TURNED_WIDTH_OF_LINE = 6;

/** A text that starts with a number, in digits or in words. */
export const NUMBER_FIRST = new RegExp(`^(?:${DIGIT}|${SPOKEN_NUMBER}(?:$|กว่า|${COUNTED}))`, "u");
/** These wait for the number behind them. */
export const AWAITS_NUMBER = /(?:เหลือ|ลด|ราคา|เพียง|แค่|ครบ|เกิน|กว่า|ถึง|ประมาณ|ราว|เกือบ|อีก|รอ|ละ|(?<!ใช้)เวลา|ตั้งแต่|เริ่มต้น|เริ่มต้นที่|เริ่มที่|ไม่เกิน|อายุ|กำไร|รายได้|ยอด|ตั้ง|แถม|ซื้อ|จ่าย|ทั้งหมด|รวม|นาน|ไป|มา)\s*$/u;

const valueOf = (digits: string | undefined, spoken?: string) => digits
  ? Number([...digits].map((digit) => THAI_DIGITS.includes(digit) ? THAI_DIGITS.indexOf(digit) : digit).join(""))
  : spoken ? SPOKEN.indexOf(spoken) : 0;

type Found = ListMark & { number: number; kind: string; opens: boolean };

/** Keeps the marks that count up from one, and those that open a line. */
function counted(found: readonly Found[], least: number, alone: (mark: Found) => boolean): Found[] {
  const kept = new Set<Found>();
  let run: Found[] = [];
  const close = () => { if (run.length >= least) run.forEach((mark) => kept.add(mark)); run = []; };
  for (const mark of found) {
    if (mark.number === (run.at(-1)?.number ?? 0) + 1) run.push(mark);
    else if (mark.number === 1) { close(); run = [mark]; }
    if (alone(mark)) kept.add(mark);
  }
  close();
  return [...kept];
}

/** The numbers a script gives the points of a list. Prices, times, dates and versions are none. */
export function listMarks(text: string): ListMark[] {
  const lineStart = (at: number) => /(?:^|\n)[^\S\n]*$/u.test(text.slice(0, at));
  const opens = (at: number) => /(?:^|[\s,.!?…:;"“(])$/u.test(text.slice(0, at)) && !LEANS_ON.test(text.slice(0, at));
  const followed = (end: number) => /^[\s:.)-]*[\p{L}\p{N}"“(]/u.test(text.slice(end));
  const mark = (start: number, end: number, number: number, kind: string): Found => ({ start, end, number, kind, opens: opens(start) });

  const plain: Found[] = [], bare: Found[] = [], named: Found[] = [], all: ListMark[] = [];
  for (const m of text.matchAll(PLAIN)) {
    const number = valueOf(m[1] ?? m[2] ?? m[3] ?? m[4]);
    if (number) plain.push(mark(m.index, m.index + m[0].length, number, m[2] ? "#" : "."));
  }
  for (const m of text.matchAll(NAMED)) {
    const end = m.index + m[0].length;
    if (!COUNTS.test(text.slice(end)) && !ABOUT_POINT.test(text.slice(0, m.index)) && !COUNTED_KIND.test(text.slice(0, m.index)) && !new RegExp(`^${GAP}(?:${MONTH})`, "iu").test(text.slice(end))) {
      named.push(mark(m.index, end, valueOf(m[2], m[3]), m[1].toLowerCase()));
    }
  }
  for (const m of text.matchAll(NAMED_END)) if (!ABOUT_POINT.test(text.slice(0, m.index))) named.push(mark(m.index, m.index + m[0].length, /แรก/u.test(m[0]) ? 1 : 99, ""));
  named.sort((a, b) => a.start - b.start);
  for (const m of text.matchAll(ORDER)) all.push({ start: m.index, end: m.index + m[0].length });
  for (const m of text.matchAll(BARE)) {
    const end = m.index + m[0].length;
    if (!COUNTS.test(text.slice(end)) && !LEANS_ON.test(text.slice(0, m.index))) bare.push(mark(m.index, end, valueOf(m[1], m[2]), m[1] ? "1" : "one"));
  }

  all.push(...counted(plain.filter(({ kind }) => kind === "."), 2, (found) => lineStart(found.start)));
  all.push(...plain.filter(({ kind, opens: free }) => kind === "#" && free));
  // "ข้อแรกเก็บเงินข้อสองจดทุกวัน" has no spaces, so there the counting itself is the sign.
  all.push(...counted(named, 2, (found) => found.opens));
  if (!plain.length) {
    all.push(...counted(bare.filter(({ kind }) => kind === "1"), 3, () => false));
    all.push(...counted(bare.filter(({ kind }) => kind === "one"), 2, () => false));
  }
  for (const m of text.matchAll(BULLET)) all.push({ start: m.index, end: m.index + m[0].length });
  const first = text.match(/^\s*([✅☑✔✓📌⭐🔥])/u)?.[1];
  if (first) for (const m of text.matchAll(TICK)) if (m[0].startsWith(first)) all.push({ start: m.index, end: m.index + m[0].length });
  const sorted = all.filter(({ end }) => followed(end)).sort((a, b) => a.start - b.start || b.end - a.end);
  return sorted.filter(({ start }, index) => !sorted.slice(0, index).some((before) => start < before.end));
}

const YEAR_OF_DATE = new RegExp(`(?:${MONTH})${GAP}${ERA}$`, "iu");
const NEXT_ONE = /^ที่(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|[^\S\r\n]*[0-9๐-๙])/u;
const TELEPHONE = /^0[0-9]{1,2}[- ]?[0-9]{3}[- ]?[0-9]{3,4}(?![0-9])/u;

/** A number that does not count the word after it: "ราคา 199 วันนี้" (but "3 วันนี้" may be three days), "เบอร์ 5 เสียง". */
export function countsNothing(text: string, match: RegExpMatchArray): boolean {
  // "ก.พ. 2570 ร้านค้า", "081-234-5678 ร้านเปิด": the number is complete without the word after it.
  if (/^[0-9๐-๙]/u.test(match[0]) && /[ก-๙]$/u.test(match[0]) && (YEAR_OF_DATE.test(text.slice(Math.max(0, match.index! - 24), match.index)) && /^[0-9๐-๙]{4}/u.test(match[0]) || TELEPHONE.test(match[0]))) return true;
  // "15,500 อันไหนคุ้มกว่า": it asks which one.
  if (/^[0-9๐-๙].*[ก-๙]$/u.test(match[0]) && /^(?:ไหน|ใด)/u.test(text.slice(match.index! + match[0].length))) return true;
  // "ข่าวที่สอง แอปแปลภาษา": the second one, and then what it says.
  if (/^[ก-๎]+[^\S\r\n]+[ก-๎]+$/u.test(match[0]) && /ที่$/u.test(text.slice(Math.max(0, match.index! - 3), match.index))) return true;
  // "รัชดา 19 ห้อง 1 นอน": the room has its own number.
  if (/^[0-9๐-๙].*(?:ห้อง|ชั้น|หน้า|ข้อ|ตอน|บท|รุ่น)$/u.test(match[0]) && /^[^\S\r\n]*[0-9๐-๙]/u.test(text.slice(match.index! + match[0].length))) return true;
  // "ไม่ต่ำกว่า 30 บรรทัดที่สอง…": the second line starts there.
  if (/^[0-9๐-๙].*[ก-๙]$/u.test(match[0]) && NEXT_ONE.test(text.slice(match.index! + match[0].length))) return true;
  if (/^[0-9๐-๙]/u.test(match[0]) && LABELLED.test(text.slice(Math.max(0, match.index! - 24), match.index)) && LABEL_COUNTS_NO.test(match[0])) return true;
  const unit = match[0].search(/[ก-๙]+$/u);
  const digits = match[0].match(/^[0-9๐-๙,]+/u)?.[0].replace(/,/gu, "") ?? "";
  return unit > 0 && digits.length > 1 && valueOf(digits) > 31 && TODAY.test(text.slice(match.index! + unit));
}

/** One amount, date, time or address of a caption, from its first to its last sign. */
export interface ReadValue { start: number; end: number; kind: string; /** How much a viewer wants it; 0 is nothing to point at. */ weight: number }

const MONEY = /^(?:baht|dollar|บาท|สตางค์|ดอลลาร์|เหรียญ|เยน|วอน|ยูโร|หยวน)/u;
const DURATION = /^(?:second|minute|hour|day|week|month|year|วินาที|วิ|นาที|ชั่วโมง|ชม|วัน|คืน|สัปดาห์|อาทิตย์|เดือน|ปี)/u;
const LENGTH = /^(?:มิลลิเมตร|เซน|ซม|เมตร|กิโล|กม|ฟุต|นิ้ว|ไมล์|km|cm|mm|m)/u;
const PER = `(?:${GAP}ต่อ${GAP}(?:ปี|เดือน|สัปดาห์|วัน|คืน|ชั่วโมง|นาที|คน|ครั้ง|ชิ้น|กล่อง|ขวด|ท่าน|หน่วย|ตัว|ห้อง|ลิตร|กิโล))?`;
const AT_LEAST = "สูงสุด|ต่ำสุด|เริ่มต้น|มากกว่า|น้อยกว่า|อย่างน้อย|อย่างมาก|ไม่เกิน|ไม่ถึง|ขั้นต่ำ|ขั้นสูง|เกิน|ต่ำกว่า";
const SHORT_UNIT = "ตร\\.?ม\\.?|ตร\\.?ว\\.?|(?:ชม|มก|กก|ซม|กม|มม|มล|ลบ\\.ม)(?:\\.|(?![ก-๙]))|(?:GB|TB|MB|KB|kg|km|cm|mm|ml|cc|mg|mAh|kWh|Wh|kW|Hz|GHz|MHz|fps|bpm|rpm|mph|Mbps|Gbps|MP|px|inch|ft|sqm|oz|lbs?|k?cal|BTU|pcs|W|V|L|g)(?![A-Za-z])";
const UNITS = `%|เปอร์เซ็นต์|ห้องนอน|ห้องน้ำ|${SHORT_UNIT}|${COUNTED}|${OFTEN_COUNTED}|เที่ยว|ที่นั่ง|โรงงาน|${ENGLISH_UNITS}`;
const UNTIL = `${GAP}(?:[-–—]|ถึง)${GAP}`;
const SPAN_OF = (source: string) => `${source}(?:${UNTIL}${source})?`;
const TIME = `${DIGIT}{1,2}[.:]${DIGIT}{2}`;
const LABELS = "ม\\.|ป\\.|อ\\.|เบอร์|รุ่น|รุ่นที่|เวอร์ชัน|เวอร์ชั่น|อันดับ|อันดับที่|ห้อง|ชั้น|ชั้นที่|ข้อ|ข้อที่|หน้า|บท|ตอน|ตอนที่|ระดับ|เลเวล|สาย|ที่|ปี|ซอย|ประตู|เลขที่|พ\\.ศ\\.|ค\\.ศ\\.|วันที่|อายุ";

const READ: { kind: string; weight: number; pattern: RegExp }[] = ([
  ["contact", 7, `(?<!${DIGIT})(?:0${DIGIT}{1,2}|\\+66[- ]?${DIGIT}{1,2})[- ]?${DIGIT}{3,4}[- ]?${DIGIT}{3,4}(?!${DIGIT})`],
  ["contact", 7, "(?:https?:\\/\\/)?(?<![A-Za-z0-9.-])(?:[A-Za-z0-9-]+\\.)+(?:com|net|org|co|th|io|me|ai|app|shop|store|asia|info|dev|link|ly)(?![A-Za-z])(?:\\/[^\\s]*)?"],
  ["contact", 7, "@[A-Za-z0-9._-]*[A-Za-z0-9]"],
  ["contact", 7, "(?<=(?:ไอดี|(?<![A-Za-z])id)[\\s:：]*)[A-Za-z0-9._-]*[A-Za-z0-9]{2}"],
  ["date", 4, `${NOT_IN_NUMBER}${DIGIT}{1,2}(?:${GAP}[-–]${GAP}${DIGIT}{1,2})?${GAP}(?:${MONTH})(?:${GAP}${ERA}${DIGIT}{2,4}(?!${DIGIT}))?`],
  ["date", 4, `${NOT_IN_NUMBER}${DIGIT}{1,2}\\/${DIGIT}{1,2}(?:\\/${DIGIT}{2,4})?(?![\\/${DIGIT.slice(1, -1)}])`],
  ["date", 4, `(?:${MONTH})${GAP}${ERA}${DIGIT}{4}(?!${DIGIT})`],
  ["clock", 4, `${NOT_IN_NUMBER}${SPAN_OF(TIME)}${GAP}(?:น\\.?(?![ก-๙])|นาฬิกา|a\\.?m|p\\.?m)`],
  ["clock", 4, `${NOT_IN_NUMBER}${DIGIT}{1,2}:${DIGIT}{2}(?!${DIGIT})`],
  // "10.00-20.00", but not "35.50-40.00 บาท".
  ["clock", 4, `${NOT_IN_NUMBER}${TIME}${UNTIL}${TIME}(?!${DIGIT}|${GAP}(?:%|บาท|ดอลลาร์|พัน|หมื่น|แสน|ล้าน|เปอร์|กรัม|กิโล|เมตร|เซน|ลิตร))`],
  ["clock", 4, `${NOT_IN_NUMBER}${SPAN_OF(`${DIGIT}{1,2}`)}${GAP}(?:โมง|ทุ่ม)(?:ครึ่ง|ตรง|เช้า|เย็น)?`],
  ["clock", 4, `(?:ตี|บ่าย)${GAP}[1-5](?!${DIGIT})(?:${GAP}โมง)?(?:${GAP}ครึ่ง)?`],
  ["", 0, "(?:(?:ตี|บ่าย)(?:หนึ่ง|สอง|สาม|สี่|ห้า)|(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|สิบเอ็ด)(?:โมง|ทุ่ม))(?:ครึ่ง|ตรง|เช้า|เย็น|สิบห้า|สามสิบ)*"],
  ["share", 6, `${NOT_IN_NUMBER}${NUMBER}${GAP}(?:ใน|จาก)${GAP}${NUMBER}(?![,.:/-]?${DIGIT})(?:${GAP}(?:${COUNTED}))?`],
  ["name", 3, "(?<![A-Za-z0-9-])(?=[A-Za-z0-9-]*[A-Z])[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+(?![A-Za-z0-9-])"],
  ["name", 3, `(?<![A-Za-z])[A-Z][A-Za-z.&+]*${GAP}${DIGIT}{1,4}(?![,.:/]?${DIGIT}|${GAP}(?:${UNITS})|[^\\S\\r\\n]+(?!(?:is|has|was|now|for|with|and|or|on|in|at|to)(?![a-z]))[a-z])`],
  ["name", 3, `(?<![A-Za-z])[a-z][A-Z][A-Za-z]+${GAP}${DIGIT}{1,4}(?!${DIGIT}|${GAP}(?:${UNITS}))`],
  ["count room", 5, `${NOT_IN_NUMBER}[1-9]${GAP}(?:นอน|น้ำ)(?=$|[^ก-๙])`],
  // "4-7-8" is one thing to remember.
  ["number", 3, `${NOT_IN_NUMBER}${DIGIT}+(?:-${DIGIT}+){2,}(?!${DIGIT})`],
] as [string, number, string][]).map(([kind, weight, source]) => ({ kind, weight, pattern: new RegExp(source, "gu") }));
const AMOUNT = new RegExp(`(?:(?:${AT_LEAST})${GAP})?[+−-]?(?:[฿$€¥]${GAP})?${NOT_IN_NUMBER}${SPAN_OF(NUMBER)}\\+?(?:${GAP}(?:ร้อย|พัน|หมื่น|แสน|ล้าน)(?![ก-๙]*ละ))*(?:${GAP}(?:${ENGLISH_MANY})(?![A-Za-z]))*(?:${GAP}กว่า)?`, "gu");
const SPOKEN_AMOUNT = new RegExp(`(?:(?:${AT_LEAST}|หลาย)${GAP})?(?<!${SPOKEN_NUMBER})${SPOKEN_NUMBER}(?:กว่า|เศษ)?`, "gu");
/** "15,500 อันไหนคุ้มกว่า" and "2498 ชามละ…" count nothing. */
const UNIT_AFTER = new RegExp(`^${GAP}(${UNITS})(?!${GAP}(?:ละ|ไหน|ใด))${PER}`, "u");
const LABEL_BEFORE = new RegExp(`(?:${LABELS})${GAP}#?$`, "u");

const kindOfUnit = (unit: string, money: boolean) => money || MONEY.test(unit) ? "money"
  : /^(?:%|เปอร์)/u.test(unit) ? "percent" : DURATION.test(unit) ? "time" : LENGTH.test(unit) ? "length" : `count ${unit}`;

/** The values of a text, left to right. `edges` are its word edges: a value never ends inside a word. */
export function readValues(text: string, edges: ReadonlySet<number>): ReadValue[] {
  const values: ReadValue[] = [];
  const add = (start: number, end: number, kind: string, weight: number) => {
    if (values.every((value) => end <= value.start || start >= value.end)) values.push({ start, end, kind, weight });
  };
  const wordEnds = (at: number) => at >= text.length || edges.has(at) || !/[ก-๙A-Za-z]/u.test(text[at]);
  for (const { kind, weight, pattern } of READ) {
    for (const match of text.matchAll(pattern)) if (wordEnds(match.index + match[0].length)) add(match.index, match.index + match[0].length, kind, weight);
  }
  const amount = (match: RegExpMatchArray, spoken: boolean) => {
    const start = match.index!, digits = match[0].search(/[0-9๐-๙฿$€¥+−-]/u);
    const number = start + Math.max(0, spoken ? 0 : digits);
    let end = start + match[0].length;
    const signed = /[฿$€¥]/u.test(match[0]), many = /(?:พัน|หมื่น|แสน|ล้าน|thousand|illion)/u.test(match[0]);
    const unit = UNIT_AFTER.exec(text.slice(end));
    // "ชั้น 1", but "ตลอดสาย 65 บาท" and "อายุ 25 ปี".
    const labelled = !spoken && LABEL_BEFORE.test(text.slice(0, number)) && !(unit && (/^(?:money|percent|length)$/u.test(kindOfUnit(unit[1], signed)) || /อายุ\s*$/u.test(text.slice(0, number)) && DURATION.test(unit[1])
      // "ตั้งเป้าไว้ที่ 60,000 ถุง" aims at an amount.
      || /(?<!เลข|อันดับ|[ก-๎](?:คน|ครั้ง|วัน|รุ่น|ตอน|ข้อ|ชั้น))ที่\s*$/u.test(text.slice(0, number)) && /^[0-9๐-๙]{3}|^[0-9๐-๙]{1,3},/u.test(text.slice(number))));
    if (unit && !labelled) {
      let to = end + unit[0].length;
      if (!wordEnds(to)) to = end + unit[0].indexOf(unit[1]) + unit[1].length;
      const whole = Object.assign([text.slice(number, to)], { index: number }) as unknown as RegExpMatchArray;
      if (wordEnds(to) && !countsNothing(text, whole)) {
        const kind = kindOfUnit(unit[1], signed);
        return add(start, to, kind, kind === "money" || kind === "percent" ? 6 : 5);
      }
    }
    // "ล้าน" of "ล้านนา" is no number.
    if (!wordEnds(end)) end = start + (match[0].match(/^.*[0-9๐-๙]\+?/u)?.[0].length ?? 0);
    if (end <= start) return;
    if (spoken) return add(start, end, "money", many && match[0].length > 5 ? 3 : 0);
    add(labelled ? number : start, end, signed || many ? "money" : labelled ? "label" : "number", signed || many ? 6 : labelled ? 2 : /[0-9๐-๙]{2}/u.test(match[0]) ? 3 : 1);
  };
  for (const match of text.matchAll(AMOUNT)) amount(match, false);
  for (const match of text.matchAll(SPOKEN_AMOUNT)) if (edges.has(match.index)) amount(match, true);
  return values.sort((a, b) => a.start - b.start);
}

/** Holds "เบาะแสที่ 1" together. Where the same thing is numbered from one up, each of them opens a caption. */
function ordinalMarks(text: string, edges: readonly number[], hold: (from: number, to: number) => void): ListMark[] {
  const runs = new Map<string, ListMark[]>();
  for (const match of text.matchAll(ORDINAL)) {
    const end = match.index + match[0].length, before = text.slice(0, match.index);
    const from = Math.max(0, ...edges.filter((edge) => edge < match.index && edge > match.index - 14));
    const noun = /^[ก-๎]+$/u.test(text.slice(from, match.index)) && !LEANS_ON.test(before) ? text.slice(from, match.index) : "";
    const run = runs.get(noun) ?? [];
    if (noun && valueOf(match[1]) === run.length + 1) runs.set(noun, [...run, { start: from, end }]);
    // "ที่ 3 คนนั่ง" may be three people.
    if (noun || !COUNTS.test(text.slice(end))) hold(noun ? from : match.index, end);
  }
  return [...runs.values()].flatMap((run) => run.length > 1 ? run : []);
}

/** A word that turns the meaning, with all it turns, or as much of that as one caption can hold. */
function turnedSpans(text: string, edges: readonly number[], widest: number): [number, number][] {
  const spans: [number, number][] = [], breaks = new Map(phraseBreaks(text).map(({ index, cost }) => [index, cost]));
  edges.forEach((from, index) => {
    const turn = TURNS.exec(text.slice(from, from + 14))?.[0];
    if (!turn) return;
    let last = index;
    while (last < edges.length && edges[last] < from + turn.length) last++;
    if (last <= index || last >= edges.length - 1 || TURNS_NOTHING.test(text.slice(Math.max(0, from - 12), from))) return;
    for (let taken = 0; last < edges.length - 1; last++, taken++) {
      const at = edges[last], next = text.slice(at, edges[last + 1]);
      // "ไม่ใช่ | เพราะ…": that word says nothing yet.
      const hangs = !taken && text.endsWith("ไม่ใช่", at) && /^(?:เพราะ|ที่|เพื่อ|ตอน)/u.test(text.slice(at));
      if (!/^[ก-๎]/u.test(next) || NEW_THOUGHT.test(text.slice(at)) && !hangs || text.endsWith("เด็ดขาด", at)) break;
      if (taken > (widest > TURNED_WIDTH_OF_LINE ? 1 : 0) && baseGraphemeCount(text.slice(from, edges[last + 1])) > widest) break;
      if (taken > 0 && (breaks.get(at) ?? 4) <= 1) break;
    }
    // "ขาย | ไม่ได้", "นอน | ไม่หลับ": it turns the verb before it.
    const before = text.slice(Math.max(0, from - 12), from);
    const verb = turn === "ไม่" && /[ก-๎]$/u.test(before) && !NO_VERB.test(before) && !breaks.has(from) ? edges[index - 1] ?? from : from;
    if (edges[last] > from + turn.length) spans.push([baseGraphemeCount(text.slice(verb, edges[last])) <= widest + 2 ? verb : from, edges[last]]);
  });
  for (const match of text.matchAll(TURNS_ENGLISH)) {
    const next = edges.find((edge) => edge > match.index + match[0].length);
    if (next !== undefined) spans.push([match.index, next]);
  }
  return spans;
}

/** `edges` are the word edges of the text, ascending, both ends included. */
export function captionHolds(text: string, edges: readonly number[], turnedWidth = TURNED_WIDTH): CaptionHolds {
  if (isFirstLookText()) return NONE;
  const held = new Set<number>();
  const words = new Set(edges);
  const wordEnd = (at: number) => edges.find((edge) => edge >= at) ?? text.length;
  const hold = (from: number, to: number) => { for (let i = from + 1; i < to; i++) held.add(i); };
  for (const pattern of [...VALUES, LATIN_NAME]) {
    for (const match of text.matchAll(pattern)) {
      const end = match.index + match[0].length;
      // "3 ที" of "3 ทีม" and "สอง" of "สองข้าง" are other words.
      if (words.has(end) && !countsNothing(text, match)) hold(match.index, end);
    }
  }
  for (const match of text.matchAll(ACCOUNT)) {
    hold(match.index - (ACCOUNT_ON.exec(text.slice(Math.max(0, match.index - 27), match.index))?.[0].length ?? 0), match.index + match[0].length);
  }
  for (const match of text.matchAll(SPOKEN_COUNT)) {
    const end = match.index + match[0].length;
    if (words.has(match.index) && words.has(end) && !countsNothing(text, match)) hold(match.index, end);
  }
  for (const pattern of [SHARE, ROOMS, SHORT_UNITS, ORDINAL_SPOKEN]) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index + match[0].search(/\S/u), end = match.index + match[0].length;
      if (words.has(end) || !/[ก-๙]$/u.test(match[0])) hold(start, end);
    }
  }
  const ordinals = ordinalMarks(text, edges, hold);
  for (const [from, to] of turnedSpans(text, edges, turnedWidth)) hold(from, to);
  for (const match of text.matchAll(PLACE)) {
    const end = match.index + match[0].length;
    if (words.has(match.index) && words.has(end)) hold(match.index, wordEnd(end + 1));
  }
  for (const [from, to] of compoundSpans(text, (at) => words.has(at))) hold(from, to);
  // "โควิด19" and "เบอร์1" are written as one word.
  for (const { index } of text.matchAll(/(?<=[ก-๎])[0-9๐-๙]/gu)) held.add(index);
  const marks = [...ordinals, ...listMarks(text)].sort((a, b) => a.start - b.start).filter(({ start }) => words.has(start) || !/[\p{L}\p{M}\p{N}]/u.test(text[start - 1] ?? ""));
  const points = marks.map(({ start, end }) => {
    let word = end;
    while (word < text.length && !/[\p{L}\p{N}]/u.test(text[word])) word++;
    const until = wordEnd(word + 1);
    hold(start, until);
    return { start, end, until };
  });
  for (const { start } of points) held.delete(start);
  return { edges: held, points };
}
