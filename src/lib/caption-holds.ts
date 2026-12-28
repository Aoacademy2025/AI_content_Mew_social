import { isFirstLookText } from "./look";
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
  "ปี เดือน สัปดาห์ อาทิตย์ วัน คืน ชั่วโมง ชม นาที วินาที วิ บาท สตางค์ ดอลลาร์ เหรียญ เยน วอน ยูโร หยวน ล้าน แสน หมื่น พัน ร้อย เปอร์เซ็นต์ เปอร์เซนต์ เท่า "
  + "กระปุก ขวด ซอง แพ็ก แพ็ค แพค กล่อง ลัง ถุง แก้ว จาน ชาม ถ้วย ชิ้น อัน คน ท่าน ราย คู่ หลอด แท่ง แผ่น เม็ด แคปซูล กระป๋อง โหล ห่อ มัด ม้วน ก้อน แผง หยด คัน ลำ เรือน เส้น ผืน ใบ ดอก ฟอง ซีก กลีบ ช้อน ช้อนโต๊ะ ช้อนชา ทัพพี "
  + "รายการ ท่า มื้อ หัวข้อ ฉาก บริษัท ร้าน สาขา แห่ง เมนู สูตร วิธี ข้อ ขั้น ขั้นตอน สเต็ป อย่าง เรื่อง สิ่ง จุด เหตุผล สาเหตุ เทคนิค เคล็ดลับ ทริค ครั้ง รอบ หน ประเทศ จังหวัด หมู่บ้าน เล่ม ฉบับ คำ ประโยค บรรทัด ตัวอักษร คลิป โพสต์ ออเดอร์ คำสั่งซื้อ โปรเจกต์ "
  + "คะแนน ดาว แต้ม วิว ไลก์ กรัม กก กิโล กิโลกรัม มิลลิกรัม ขีด ตัน ปอนด์ ลิตร มิลลิลิตร มล ซีซี ออนซ์ เมตร เซนติเมตร เซน เซนต์ ซม มิลลิเมตร กิโลเมตร กม ฟุต นิ้ว ไมล์ ไร่ ตารางวา ตารางเมตร ตร\\.ม\\. ตร\\.ว\\. องศา แคลอรี แคลอรี่ วัตต์ โวลต์ แอมป์ หน่วย ยูนิต พิกเซล เฟรม",
);
/** These also open a sentence part ("ราคา 590 ขนาดเล็ก", "iPhone 15 สีดำ"), so only after a small number of its own. */
const OFTEN_COUNTED = longestFirst(
  "ตัว ชุด เซต เซ็ต เครื่อง หลัง สาย ต้น ลูก กอง กำ หยิบ รุ่น แบบ สี ไซซ์ ไซส์ ขนาด กลิ่น รส แบรนด์ ยี่ห้อ ภาษา เมือง ห้อง ชั้น ตึก อาคาร หน้า บท ตอน ภาพ รูป เพลง เกม แอป เว็บ ไฟล์ โฟลเดอร์ ช่อง เพจ บัญชี งาน "
  + "ลูกค้า คนไข้ นักเรียน นักศึกษา พนักงาน ผู้ใช้ ผู้ติดตาม ครอบครัว ทีม กลุ่ม ที่นั่ง ระดับ เลเวล เสียง แชร์ คอมเมนต์",
);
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
  `เหลือ(?:แค่|เพียง|อีก)?${GAP}[1-3]?${DIGIT}${GAP}(?:${OFTEN_COUNTED})(?!นี้)`,
  // "ไซซ์ XL", "เกรด A".
  `(?:ไซซ์|ไซส์|รุ่น|เกรด|วิตามิน|แบบ|กรุ๊ป|ทีม)${GAP}[A-Za-z0-9][A-Za-z0-9+/-]{0,11}(?![A-Za-z0-9])`,
  `${NOT_IN_NUMBER}${NUMBER}${GAP}(?:GB|TB|MB|KB|kg|km|cm|mm|ml|cc|mg|mAh|kWh|Wh|kW|Hz|GHz|MHz|fps|bpm|rpm|mph|Mbps|Gbps|MP|px|inch|in|ft|sqm|oz|lbs?|k?cal|BTU|pcs|K|W|V|A|L|g|x)(?![A-Za-z])`,
  `${NOT_IN_NUMBER}${DIGIT}{1,2}[.:]${DIGIT}{2}${GAP}(?:น\\.|นาฬิกา|a\\.?m|p\\.?m)`,
  `(?:บ่าย${GAP})?(?:${NOT_IN_NUMBER}${DIGIT}{1,2}|${SPOKEN_NUMBER})${GAP}(?:โมง|ทุ่ม)(?:${GAP}(?:ครึ่ง|ตรง|เช้า|เย็น))?`,
  `(?:ตี|บ่าย)${GAP}(?:[1-5](?!${DIGIT})|หนึ่ง|สอง|สาม|สี่|ห้า)(?:${GAP}ครึ่ง)?`,
  // "iPhone 17", "SPF 50", but not "Shopee 500 บาท".
  `(?<![A-Za-z])[A-Za-z][A-Za-z.&+-]+${GAP}${DIGIT}{1,4}(?![,.:/-]?${DIGIT})(?!${GAP}(?:%|${COUNTED}))`,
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
const BULLET = /(?<=^|\s)(?:[•●○▪▫◦‣▸►➤🔸🔹🔶🔷◆◇■□👉]|(?<=(?:^|\n)[^\S\n]*)[-–—*✅☑✔✓📌⭐🔥])\uFE0F?(?=\s*[\p{L}\p{N}])/gu;
const TICK = /[✅☑✔✓📌⭐🔥]\uFE0F?(?=\s*[\p{L}\p{N}])/gu;
const COUNTS = new RegExp(`^${GAP}(?:${COUNTED}|${OFTEN_COUNTED})(?![ะ-ฺ็-๎])`, "u");
const LEANS_ON = /(?:ใน|ตาม|จาก|ของ|ดู|กับ|และ|หรือ|ที่|ถึง|ทำ|คือ|เป็น|ได้|แก้|ข้าม|ย้อน|อ่าน)\s*$/u;

/** "ใน 6 ขั้น 1) ทำ…": six steps, and then the first of them. "ข้อ 1 ข้อ 2" counts none. */
const COUNTED_KIND = new RegExp(`(?<!${DIGIT}|[.,:/#]|(?:${KIND})${GAP}#?)${DIGIT}{1,2}${GAP}$`, "iu");
/** "ถ้าทำข้อ 1 แล้ว" speaks about a point. */
const ABOUT_POINT = /(?:ใน|ตาม|จาก|ของ|ดู|กับ|ทำ|แก้|ข้าม|ย้อน|อ่าน|ที่|ถึง)$/u;
/** "ฉลากเบอร์ 5 เสียงเงียบ": the number belongs to its label and counts nothing. */
const LABELLED = new RegExp(`(?:เบอร์|รุ่น|เวอร์ชัน|เวอร์ชั่น|ไซซ์|ไซส์|อันดับ|ห้อง|ชั้น|ข้อ|หน้า|บท|ตอน|ระดับ|เลเวล)${GAP}$`, "u");
const LABEL_COUNTS_NO = new RegExp(`(?:${OFTEN_COUNTED})$`, "u");
/** "199 วันนี้": the price of today, not 199 days. */
const TODAY = /^(?:วัน|คืน|เดือน|ปี|สัปดาห์|อาทิตย์)(?:นี้|หน้า|ก่อน|ที่แล้ว)/u;

/** These wait for the number behind them. */
export const AWAITS_NUMBER = /(?:เหลือ|ลด|ราคา|เพียง|แค่|ครบ|เกิน|กว่า|ถึง|ประมาณ|ราว|เกือบ|อีก|รอ|ละ|(?<!ใช้)เวลา|ตั้งแต่|เริ่มต้น|เริ่มต้นที่|เริ่มที่|ไม่เกิน|อายุ|กำไร|รายได้|ยอด|แถม|ซื้อ|จ่าย|ทั้งหมด|รวม|นาน|ไป|มา)\s*$/u;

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

/** A number that does not count the word after it: "ราคา 199 วันนี้" (but "3 วันนี้" may be three days), "เบอร์ 5 เสียง". */
export function countsNothing(text: string, match: RegExpMatchArray): boolean {
  if (/^[0-9๐-๙]/u.test(match[0]) && LABELLED.test(text.slice(0, match.index)) && LABEL_COUNTS_NO.test(match[0])) return true;
  const unit = match[0].search(/[ก-๙]+$/u);
  const digits = match[0].match(/^[0-9๐-๙,]+/u)?.[0].replace(/,/gu, "") ?? "";
  return unit > 0 && digits.length > 1 && valueOf(digits) > 31 && TODAY.test(text.slice(match.index! + unit));
}

/** `edges` are the word edges of the text, ascending, both ends included. */
export function captionHolds(text: string, edges: readonly number[]): CaptionHolds {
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
  for (const match of text.matchAll(PLACE)) {
    const end = match.index + match[0].length;
    if (words.has(match.index) && words.has(end)) hold(match.index, wordEnd(end + 1));
  }
  for (const [from, to] of compoundSpans(text, (at) => words.has(at))) hold(from, to);
  // "โควิด19" and "เบอร์1" are written as one word.
  for (const { index } of text.matchAll(/(?<=[ก-๎])[0-9๐-๙]/gu)) held.add(index);
  const marks = listMarks(text).filter(({ start }) => words.has(start) || !/[\p{L}\p{M}\p{N}]/u.test(text[start - 1] ?? ""));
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
