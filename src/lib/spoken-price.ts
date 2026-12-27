/** An amount of money the way the script writes it: "890 บาท", "$20", "30 EUR". */
export type SpokenMoney = {
  text: string;
  index: number;
  /** "" when this currency has no sign the cards can draw. */
  sign: string;
};

const NOT_LATIN = "(?![a-z])";
/** Only signs that the shipped font files hold. A currency without one keeps its own words and gets no sign. */
const CURRENCIES: readonly (readonly [sign: string, before: string, after: string])[] = [
  ["฿", "฿|thb", `บาท|฿|thb${NOT_LATIN}|[.,]-(?![0-9])`],
  ["", "nt\\$|r\\$", "ดอลลาร์ไต้หวัน"],
  ["$", "(?:us|s|a|c|hk|nz)?\\$|usd", `(?:ดอล(?:ลาร์|ล่าร์|ล่า|ลา|ล์)|เหรียญ(?=สหรัฐ|ดอลลาร์|ยูเอส))(?:สหรัฐ|ดอลลาร์|ยูเอส)?(?:ฯ|อเมริกา)?|\\$|(?:usd|sgd|aud|cad|hkd|nzd)${NOT_LATIN}|dollars?${NOT_LATIN}`],
  ["€", "€|eur", `ยูโร|€|euros?${NOT_LATIN}|eur${NOT_LATIN}`],
  ["£", "£|gbp", `ปอนด์|£|gbp${NOT_LATIN}|pounds?${NOT_LATIN}`],
  ["¥", "¥|jpy|cny|rmb", `เยน|หยวน|¥|(?:jpy|cny|rmb|yen|yuan)${NOT_LATIN}`],
  ["", "[₩₫₭₹₽₱₺₦₿₴₪]|rp(?=\\.?\\s*[0-9])|rm|krw|vnd|chf", `[₩₫₭₹₽₱₺₦₿₴₪]|วอน(?!เดอร์)|ดอง|กีบ|ริงกิต|รูเปีย(?:ห์)?|รูปี|เปโซ|จ๊า[ดต]|เรียล|ฟรังก์|ฟรังค์|รูเบิล|โครน(?:า|อร์)?|ดี?นาร์|ดิรฮัม|เดอร์แฮม|ลีรา|แรนด์|เหรียญ|บิตคอย(?:น์|ท์)|(?:krw|vnd|lak|khr|mmk|myr|idr|php|inr|twd|ntd|chf|rub|sek|nok|dkk|brl|mxn|try|zar|aed|sar|pln|czk|huf|btc|eth|usdt)${NOT_LATIN}`],
];
const DIGITS = "[0-9๐-๙]+(?:,[0-9๐-๙]+)*(?:\\.[0-9๐-๙]+)?";
const NUMBER_WORDS = ["ศูนย์", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"], TIMES: Record<string, number> = { สิบ: 10, ร้อย: 100, พัน: 1e3, หมื่น: 1e4, แสน: 1e5 };
const BIG = "ร้อย|พัน|หมื่น|แสน|ล้าน", WORD = `${NUMBER_WORDS.join("|")}|เอ็ด|ยี่|สิบ|${BIG}`;
const COUNT = `(?:${DIGITS}|(?:${WORD}){1,18})(?:\\s*(?:${BIG}))?`;
/** "สองพัน ห้าร้อย" and "2 พัน 500" are one number. */
const NUMBER = `${COUNT}(?:(?<=${BIG})\\s+${COUNT})*`;
const SATANG = `(?:(?<=บาท)\\s*(?:[0-9๐-๙]{1,2}|(?:${WORD}){1,4})\\s*สตางค์)?`;
const AMOUNT = new RegExp(
  `(?<![0-9๐-๙,.])(?:(?<![a-z])(${CURRENCIES.map(([, before]) => before).join("|")})\\s*)?(${NUMBER}(?:\\s*(?:[-–—]|ถึง)\\s*${NUMBER})?)(?:\\s*(${CURRENCIES.map(([, , after]) => after).join("|")}))?${SATANG}`,
  "giu",
);
const HEAVY = /(?:หนัก|เค้ก|ขนาด|บรรจุ|เนื้อ|กระดาษ|ดัมเบล|ไซ[ซส]์|ลูกเหล็ก)[^0-9๐-๙]{0,14}$/u;
const signOf = (place: 1 | 2, unit: string) => CURRENCIES.find(row => new RegExp(`^(?:${row[place]})$`, "iu").test(unit))?.[0];

export function spokenMoney(text: string): SpokenMoney[] {
  return [...text.matchAll(AMOUNT)].flatMap(found => {
    const [whole, before, , after] = found, unit = before ?? after;
    // "เค้ก 2 ปอนด์" is a weight.
    if (!unit || !before && /^(?:ปอนด์|pounds?)$/iu.test(after) && HEAVY.test(text.slice(0, found.index))) return [];
    return [{ text: whole.trim(), index: found.index!, sign: (before ? signOf(1, before) : signOf(2, after)) ?? "" }];
  });
}

const NAMED: readonly (readonly [string, RegExp])[] = [
  ["฿", /บาท|฿|(?<![a-z])thb(?![a-z])/iu],
  ["$", /ดอล(?:ลาร์|ล่าร์|ล่า|ล์)|(?<![a-z])(?:us)?\$|(?<![a-z])usd(?![a-z])/iu],
  ["€", /ยูโร(?!ป)|€|(?<![a-z])eur(?![a-z])/iu],
  ["£", /(?:เงิน|สกุล|เป็น)ปอนด์|ปอนด์สเตอร์ลิง|£|(?<![a-z])gbp(?![a-z])/iu],
  ["¥", /(?:เงิน|สกุล|เป็น)(?:เยน|หยวน)|¥|(?<![a-z])(?:jpy|cny|rmb)(?![a-z])/iu],
  ["", /(?:เงิน|สกุล|เป็น)(?:วอน|ดอง|กีบ|ริงกิต|รูปี|เปโซ|จ๊า[ดต]|ฟรังก์|รูเบิล)|บิตคอย(?:น์|ท์)|[₩₫₭₹₽₱₺₦₿]/u],
];
/**
 * The sign for a picture of money: from the words themselves, then from the other lines
 * of the card, else baht. "" for a currency without a sign, or for two of them at once.
 */
export function currencySign(text: string, context: readonly string[] = []): string {
  for (const words of [text, context.join("\n")]) {
    const amounts = new Set(spokenMoney(words).map(({ sign }) => sign));
    const signs = amounts.size ? amounts : new Set(NAMED.filter(([, named]) => named.test(words)).map(([sign]) => sign));
    if (signs.size) return signs.size > 1 ? "" : [...signs][0];
  }
  return "฿";
}

/** The number an amount stands for. NaN for a range and for words that do not add up. */
function valueOf(text: string): number {
  const tokens = text.replace(/[๐-๙]/gu, n => String(n.charCodeAt(0) - 0x0e50)).replace(/,(?=[0-9])/gu, "").replace(/(?<=บาท).*/u, "")
    .match(new RegExp(`[0-9]+(?:\\.[0-9]+)?|${WORD}|[-–—]|ถึง`, "gu")) ?? [];
  let total = 0, part = 0, digit: number | undefined, last = Infinity;
  for (const token of tokens) {
    if (token === "ล้าน") { total += (part + (digit ?? (part ? 0 : 1))) * 1e6; part = 0; digit = undefined; last = Infinity; continue; }
    const times = TIMES[token];
    if (times) {
      if (times >= last) return NaN;
      part += (digit ?? 1) * times; digit = undefined; last = times;
      continue;
    }
    const n = /^[0-9]/u.test(token) ? Number(token) : token === "เอ็ด" ? 1 : token === "ยี่" ? 2 : NUMBER_WORDS.indexOf(token);
    if (n < 0 || digit !== undefined || n >= last) return NaN;
    digit = n;
  }
  return tokens.length ? total + part + (digit ?? 0) : NaN;
}

/**
 * What an amount is, from the words around it. `final` is surely what the buyer pays,
 * `price` a plain price, `old` the price before a cut, `off` what a cut takes away,
 * `spared` a saving that is already in the price. `aside` is money for something else
 * (a fee, a deposit, an instalment, a limit, several pieces) and `other` is not this price
 * at all: another shop's, tomorrow's, a price that is denied or asked about.
 */
export type MoneyUse = "final" | "price" | "old" | "off" | "spared" | "aside" | "other" | "unknown";
const ITEM = "ตัว|ชิ้น|อัน|ชุด|คู่|กล่อง|รุ่น|เล่ม|ใบ|เซ็ต|เซต|แก้ว|จาน|ชาม|ถุง|ขวด|แพ็[กค]|แผ่น|ผืน|ดอก|ต้น|ลูก|เม็ด|ซอง|หลอด|กระปุก|กระป๋อง|เครื่อง|คัน|เส้น|วง|ก้อน|ไม้|กิโล(?:กรัม|เมตร)?|ขีด|โหล|ห่อ|มัด|ช่อ|คอร์ส|เมนู|แท่ง|ตลับ|ลัง|พวง|เมตร|ม้วน|บาน|ตู้|เรือน|หลัง|ฉบับ|ถาด|หม้อ|แผง|ห้อง|แบบ|สี|อย่าง|ไซ[ซส]์|รายการ|แพ็[กค]เกจ|โต๊ะ|เตียง|ฟอง|ลิตร|คลาส|ภาพ|รูป|ถ้วย|ถัง|เข่ง|กอง|ด้าม|สาย|ไห|ปี๊บ";
const TIME = "วัน|เดือน|ปี|สัปดาห์|อาทิตย์|ชั่วโมง|ชม\\.?|นาที|งวด|คืน|ครั้ง|รอบ|มื้อ";
const MANY = "(?:(?<![0-9๐-๙.])(?:[2-9๒-๙]|[1-9๑-๙][0-9๐-๙]+)|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)";
const NOW = "(?:เฉพาะ|ภายใน|แค่)?(?:วัน|ตอน|เดี๋ยว|ขณะ|ช่วง|ไลฟ์|รอบ|เดือน|สัปดาห์|อาทิตย์|คืน|ปี|โปร)นี้(?:เท่านั้น)?|(?:เฉพาะ|ช่วง)?ในไลฟ์(?:นี้)?";

/** Things a shop sells. */
const THINGS = "(?:เสื้อ|กางเกง|กระโปรง|เดรส|รองเท้า|กระเป๋า|หมวก|แว่น|นาฬิกา|แหวน|สร้อย|ต่างหู|กำไล|ครีม|เซรั่ม|โลชั่น|สบู่|แชมพู|ลิป|แป้ง|กันแดด|น้ำหอม|มาส์ก|หูฟัง|ลำโพง|มือถือ|โทรศัพท์|เคส|สายชาร์จ|พาวเวอร์แบงก์|กล้อง|โน้ตบุ๊ก|คีย์บอร์ด|เมาส์|พัดลม|หม้อ|กระทะ|แก้ว|ขวด|จาน|ผ้า|หมอน|ที่นอน|เตียง|โต๊ะ|เก้าอี้|โซฟา|ตู้|ชั้นวาง|โคมไฟ|หลอดไฟ|กาแฟ|ชา|น้ำ|นม|ขนม|เค้ก|คุกกี้|ข้าว|ก๋วยเตี๋ยว|อาหาร|วิตามิน|คอลลาเจน|คอร์ส|คลาส|หนังสือ|อีบุ๊ก|เทมเพลต|ตั๋ว|แพ็กเกจ|เซ็ต|ชุด|บุฟเฟต์|สินค้า|ของเล่น|ตุ๊กตา|ต้นไม้|ดอกไม้|ทุเรียน|มะม่วง|ผลไม้|สมุด|ปากกา|ร่ม|กล่อง|ถุง|รถ|บ้าน|คอนโด|ห้อง|ทัวร์|บัตร|ทำ(?:เล็บ|ผม|สี|ความสะอาด|โลโก้|เว็บ)|ตัดผม|นวด|สปา|ต่อ(?:ขนตา|ผม)|ล้าง(?:รถ|แอร์)|ซัก(?:ผ้า|รองเท้า)|ถ่ายรูป|เพ้นท์|ฟิลเลอร์|โบท็อกซ์|เลเซอร์|ทรีตเมนต์|กระบอก|แจกัน|ทริป|ไก่|หมู|ปลา|ผัก|ไอศกรีม|ไอติม|ไหมพรม)";
/** Words that turn an amount into another one, so they are no part of a name. */
const TURNS = "ปกติ|เดิม|เต็ม|ก่อน|เคย|จาก|ลด|ป้าย|เก่า|เหลือ|เพียง|แค่|พิเศษ|เริ่ม|รวม|สุทธิ|วันนี้|ตอนนี้|ละ";

/** Words that never change what an amount is. */
const PLAIN = `ที่|อยู่ที่|เป็น|คือ|ใน|ได้ใน|ก็|แต่|และ|แล้ว|จะ|มา|นะ|เลย|จ้า|ค่ะ|คะ|ครับ|ๆ|[:：=‰]|อัน|สุด(?:คุ้ม|ๆ)*|คุ้ม|ไม่แพง|ถูก(?:มาก|สุด)?(?!ลง|กว่า|ใจ|ต้อง)|เบา|น่ารัก|สบายกระเป๋า|ย่อมเยา|มิตรภาพ|น่าคบ|น่าโดน|โดนใจ|เปิดตัว|เดียว|เท่านั้น|ทั้ง(?:ร้าน|เซ็ต|ชุด)|ต่อ(?:${ITEM}|คน|ท่าน)|ปลีก|เคาะ|เท่า(?!กับ|ไ)|ตั้งไว้`;
/** The words that lead up to an amount. An amount counts only when such a row of words ends right before it. */
const STEP = [
  `(?<rate>(?:${ITEM})ละ)`, `(?<item>(?:${ITEM}|โปร(?:โมชั่น|โมชัน)?)นี้|(?:${ITEM})เดียว)`, `(?<every>ทุก(?:${ITEM}))`,
  `(?<price>ราคา(?:(?:ใหม่|นี้|ออนไลน์|(?:ใน)?ไลฟ์(?:นี้)?|หน้าเว็บ|ขาย)|${THINGS}(?!ละ)(?:(?!${TURNS}|(?:${ITEM})ละ)[^|0-9๐-๙]){0,14})?|(?<![a-z])price(?![a-z]))`, "(?<sell>ขาย(?:จริง|อยู่)?|จำหน่าย|(?<=เรา|ที่นี่)คิด)", "(?<net>¤)", "(?<all>Σ)", "(?<sum>(?:สรุป)?รวม(?:ทั้งหมด|ทั้งสิ้น|แล้ว|เป็น(?:เงิน)?|จ่าย|สุทธิ|ทุกอย่าง)*)",
  "(?<left>เหลือ)", `(?<now>${NOW})`, "(?<only>เพียง|แค่|พิเศษ|โปร(?:โมชั่น|โมชัน)?|สุทธิ|เน็ต|(?<![a-z])(?:only|just|now|sale)(?![a-z]))",
  "(?<head>(?:คน|หัว|ท่าน)ละ)", "(?<pay>จ่าย(?:เงิน|จริง|สุทธิ)*)", "(?<start>เริ่ม(?:ต้น)?(?:ที่)?)", "(?<own>เป็นเจ้าของ(?:ได้)?)", "(?<ours>ของเรา|ร้านเรา|(?:อยู่)?ที่(?:นี่|ร้านเรา|ร้านนี้))",
  "(?<was>(?:จาก)?(?:ราคา)?(?:ปกติ|(?<!สูตร|รส|แบบ|รุ่น|กลิ่น|เหมือน|ร้าน|คน)เดิม|เต็ม|ก่อนลด|หน้าร้าน|ป้าย(?:ราคา)?|เก่า)|(?<!เริ่ม|ต้น|หัก|ได้|รับ|กำไร|มา)(?:ลด(?:ราคา)?(?:มา|ลง)?)?จาก|เคย|(?:แต่|เมื่อ)ก่อน|ก่อนหน้า(?:นี้)?|(?<![a-z])was(?![a-z]))",
  PLAIN, "\\|",
].join("|");
/** Each step is taken once and for all, so repeated words cannot make the search slow. */
const LEAD = new RegExp(`(?:(?=(?<step>${STEP}))\\k<step>)+$`, "u"), TOKEN = new RegExp(STEP, "gu");

/** Someone else's price, and prices of things that are not sold here. */
const ELSE = "อื่น|ปลอม|ก๊อป|เลียนแบบ|เคาน์เตอร์|คู่แข่ง|(?:ท้อง|ตาม|ราคา|ใน)ตลาด|ราคากลาง|ทั่วไป(?!ทย)|ข้างนอก|(?:ใน|ตาม|บน)ห้าง|เซเว่น|โลตัส|(?:แบรนด์|ร้าน|เจ้า|ยี่ห้อ)[^|]{0,12}(?:ดัง|ใหญ่|หรู|เนม|นอก)|(?:บาง|หลาย)(?:ร้าน|ที่|เจ้า|คน)|^ร้าน(?!เรา|นี้|ของเรา)|(?<=\\|)ร้าน(?!เรา|นี้|ของเรา)|เพื่อน(?!ๆ)|(?<!ภู|หุบ)เขา(?!ใหญ่|ค้อ)|แม่ค้า|พ่อค้า|คนขาย|คนส่วนใหญ่|หุ้น|กองทุน|คริปโต|(?:ราคา|ค่า)(?:ทอง|น้ำมัน|เหรียญ|บิต)|สลาก|หวย|ลอตเตอรี่|รีเซล|รับซื้อ|ประกันราคา|ขาย(?:ต่อ|คืน)|จำนำ|ประมูล|ตีราคา|ประเมิน";
const BLOCKS: readonly (readonly [MoneyUse, RegExp])[] = [
  ["aside", new RegExp([
    "ค่า(?!ย)", "ภาษี|(?<![a-z])vat(?![a-z])|✗|ธรรมเนียม", "(?<!ขาย|ราคา|พร้อม)ส่ง(?!เสริม|ผล)", "ทิป(?!ส์)", "ปรับ(?=คน|$)|โดนปรับ",
    "ผ่อน(?!คลาย|ปรน|หนัก)|งวด|ดาวน์(?!โหลด)|มัดจำ|จอง|(?:แบ่ง|ผ่อน)(?:จ่าย|ชำระ)|(?<!อา|บริ|ท)หาร(?=กัน|คน|เฉลี่ย|$)|ล่วงหน้า|(?:จ่าย|โอน)(?:ก่อน|แรก|วันนี้)|ปลายทาง|(?<![0-9.])0%",
    `(?:${TIME})(?:ละ|แรก)|ราย(?:วัน|เดือน|ปี|สัปดาห์|งวด)|แรกเข้า`,
    "(?<![ใไ])ครบ(?!ชุด|เซ็ต|เครื่อง|จบ|ทุก|วงจร|รส|สูตร|ทั้ง)|ขั้นต่ำ|เกิน|ตั้งแต่|(?:มาก|น้อย|ต่ำ|สูง)กว่า|อย่าง(?:น้อย|มาก|ต่ำ)|สูงสุด|ต่ำสุด|ถึง(?=[|เป็นที่]*$)",
    "แจก(?!ัน)|แถม|มูลค่า|รางวัล|โบนัส|เครดิต|พอยต์|แต้ม|คะแนน|(?<!เ)ชิง(?!ช้า)|ลุ้น|(?<!สำ|ตำ|สำห|[ปคอ]|รอง|ต้อน|ยอม)รับ(?!ประกัน|รอง|ประทาน|หน้า|มือ|แดด|เลย|ไปเลย)",
    "(?<!ต่อ|สุด)ยอด(?!นิยม|เยี่ยม|ฮิต|มะพร้าว|ดอย|อ่อน)|ขาย(?:ได้|ไป|ดี|ออก|หมด|ของ)|ราย(?:ได้|จ่าย|รับ)|(?<!ท|ต)ราย$|กำไร|ขาดทุน|ทุน|(?<!ส)งบ(?![นรลวัาิีึืุู่้์])|เงิน(?:เดือน|เก็บ|ออม|ก้อน|ฝาก|สด|เหลือ|คืน|เข้า|ออก|ทอน)|(?:เหลือ|มี|ได้|ใช้|เสีย|หา|เติม|เพิ่ม|พก|ยืม|กด)เงิน|(?:คง|ที่|ยอด|ส่วน)เหลือ|เหลือ(?:เก็บ|อีก|ใช้|กำไร|ทุน|กิน|ติด)",
    "เก็บ(?=[|วันเดือนไว้ได้ออมแค่เพียง]*$|ออม|วันละ)|(?<![ก-๙])ออม(?!เล็ต)|ออมเงิน|หยอด|สะสม|โอน(?![ัาิีึืุู่้์])|เติม(?=$|เกม)|กู้(?!ผิว|หน้า|ผม|คืน)|หนี้|(?<!เ)บิล|บัญชี|เงินเดือน|สิ้นเดือน|กระเป๋า(?:เงิน|ตังค์|สตางค์)(?=[|เหลือมี]*$)|คอม(?:มิช|มิส)?(?:ชั่น|ชัน)|(?<=ค่า)คอม|บริจาค|ทำบุญ|เดิมพัน|แทง|ฝาก|ถอน|แลก(?!่)|(?:รับ|ซื้อ|เหมา)มา|(?:ทำ|ชง|ผสม|ปลูก)(?:กิน|ใช้)?เอง|(?<!แ|น้ำ)ตก(?=ลง|มา|[|]|$|แค่|เพียง|เป็น|ชิ้น|ตัว|แก้ว|ซอง|ขวด|เม็ด|กล่อง|อัน|แผ่น|คน|ที่)|เฉลี่ย|คิดเป็น|เท่ากับ|(?<!เวอร์)แบงก์",
    "ประมาณ|(?<!เรื่อง|ค)ราว[ๆ|]*$|เกือบ|หลัก(?=$|ร้อย|พัน|สิบ|หมื่น|แสน)|สัก$",
    "(?<!น้ำหนัก|ความ|ผู้|ลด)เพิ่ม(?!ความ|น้ำหนัก|พลัง|กล้าม|ผิว|ภูมิ|ขน|ส่วนสูง|ยอด|ลูกค้า|รส|พื้นที่|เติม)|บวก|(?<!ลด|ลดเพิ่ม)อีก(?=[|]?(?:แค่|เพียง|$))|อัป(?:เกรด|ไซ)|แลกซื้อ",
    `ซื้อ(?:คู่|${MANY}$)|ยก(?:โหล|ลัง|แพ็[กค]|เซ็ต)|(?:${ITEM})(?:ที่(?:${MANY}|สุดท้าย)|แรก|ต่อไป|สอง(?!สี))`, "สมาชิก|นักเรียน|นักศึกษา|(?:^|\\|)เด็ก|ผู้ใหญ่|ผู้สูงอายุ|ตัวแทน|ดีลเลอร์|ลูกค้า(?:ใหม่|เก่า|เดิม|ประจำ)|(?<![a-z])vip|เมื่อ(?:ซื้อ|สั่ง|ครบ|สมัคร)|ทดลอง|ตัวอย่าง|เทสเตอร์|ขายส่ง|ราคาส่ง",
  ].join("|"), "u")],
  ["other", new RegExp([
    ELSE, "สมัย(?:ก่อน|นั้น|เด็ก)|ตอนนั้น|(?:ปี|เดือน|สัปดาห์|อาทิตย์|ครั้ง|รอบ)(?:ที่แล้ว|ก่อน(?!ลด)|ที่ผ่านมา)|เมื่อวาน|ในอดีต", "พรุ่งนี้|มะรืน|หลังจาก(?:นั้น|นี้)|(?:หลัง|พอ)?หมด(?:โปร|เขต)|หลังโปร|หลังวันที่|ถัดไป|ต่อไป|(?:เดือน|ปี|สัปดาห์|อาทิตย์)หน้า|กลับ(?:ไป|เป็น|มา)|จะ(?:ขึ้น|ปรับ|กลับ|เพิ่ม)|เดี๋ยว(?!นี้)",
    "(?:ขึ้น|ต่อ|อัป?|ปรับ(?!ลด))ราคา|ราคา(?:จะ)?(?:ขึ้น|พุ่ง|ปรับ(?!ลด))|(?:ขึ้น|ปรับ)เป็น|ต่อรอง|(?:ต่าง|ห่าง)(?:กัน)?(?=[|แค่เพียง]*$)|ส่วนต่าง", "(?:^|\\|)(?:ถ้า|หาก|สมมติ)",
  ].join("|"), "u")],
  ["spared", /ประหยัด(?!ไฟ|พื้นที่|พลังงาน|น้ำ|เวลา|แบต|ที่)|เซฟ(?!ตี้|โซน)|ถูก(?:ลง|กว่า)|คืน(?:เงิน|ภาษี|ให้|กำไร)|แคชแบ็?[กค]|(?<![a-z])(?:cashback|save)(?![a-z])/u],
  ["off", /(?<!โห|ป|ส)ลด(?![ัาิีึืุู่้์])|หัก(?!มุม|เห)|คูปอง|โค้?ด|โค๊ด|(?<![a-z])(?:code|coupon|voucher|discount|off)(?![a-z])|บัตรกำนัล/u],
];
/** These count only in the phrase of the amount itself. */
const NEAR: readonly (readonly [MoneyUse, RegExp])[] = [
  ["other", new RegExp([
    "ไม่(?:ใช่|ต้อง|ได้|ถึง|เกิน|มี|เคย|เหลือ|ควร|อยาก|ยอม|คุ้ม|เอา|รวม|ขาย|จ่าย|เสีย|ซื้อ)?(?:จ่าย|ซื้อ|ขาย|แค่|เพียง|ราคา|[|])*$|ไม่ใช่|อย่า(?!ง)|หยุด(?!สิว|ผม)|(?<!ยก)เลิก|ห้าม(?!เลือด)|(?<!ทด|ตอบ)แทน|ทำไม|เบื่อ|เสียดาย|โดน|มัว|ผิด(?!หวัง)|(?<!ไม่|กำ)แพง",
    "ถ้า|(?<!ปัญ|เนื้อ|ค้น)หาก|สมมติ|(?<!ก)ว่า(?=[|]?ราคา|[|]?$)|(?<!ทัก|ท้า)ทาย|เดา|เท่าไ|กี่(?!ย)|ใครบอก|บอกราคา|เห็น(?!ผล)|สงสัย",
  ].join("|"), "u")],
  ["aside", /(?:เสีย|ใช้|มี|(?<!ทั้ง|โ)หมด|ขาด)(?:ไป|อยู่|แค่|เพียง|\|)*$|(?:ให้|ได้|พก)$/u],
];
const find = (list: typeof BLOCKS, words: string): MoneyUse | undefined => list.find(([, named]) => named.test(words))?.[0];
const blocked = (words: string) => find(BLOCKS, words);
/** The phrase before "ราคา 590 บาท" that makes it another thing's price. */
const NAMES = new RegExp(`^(?:ส่วน|แต่|และ|มี|คิด)?ค่า(?!ย)[^|]{1,20}$|(?:ผ่อน(?:ชำระ|จ่าย|สบาย)*|ดาวน์|มัดจำ|จอง|ประหยัด|ส่วนลด|ลด(?:ไป)?|คูปอง|โค้ด(?:ส่วนลด|ลด)?|มูลค่า|กำไร|ทุน|ครบ|ขั้นต่ำ|ไม่(?:ใช่|ได้|ต้อง|ถึง|เกิน)(?:จ่าย|ซื้อ)?|(?:อย่า|หยุด|เลิก)(?:จ่าย|ซื้อ)|สมาชิก|นักเรียน|นักศึกษา|ตัวแทน|พรุ่งนี้|หลังจากนั้น|หลังจากนี้|ถัดไป|ต่อไป|หน้า|(?:${ITEM})(?:ที่)?(?:${MANY}|แรก))$|แถม[^|]{0,14}$|^(?:ถ้า|หาก|เมื่อ|พอ|สมมติ|ยอด|หลัง)|หมดโปร|(?:ใคร|นึก|คิด|เดา)[^|]*ว่า$`, "u");
const others = new RegExp(ELSE, "u");
/** Something is done or happens here, so the words are not just the name of a thing. */
const DOING = /ขึ้น|(?<!เพ|ห|แป)ลง(?!สี|า)|ทั้งนั้น|(?<!ทั่ว)ไป|(?<![เส])กิน(?!เล่น|ได้)|ดื่ม|(?<!ของ)ใช้|ขอ(?![งบ])|เจอ(?!ร์)|หาย|เห็น|เคย|ยัง|ถาม|(?<!กระ)บอก|ช่วย|ทุก|ให้|ได้|(?<!สำ|ตำ|สำห|[ปคอ]|รอง|ต้อน|ยอม)รับ|เอา|แบ่ง|เก็บ|จ่าย|เสีย|ซื้อ|โดน|ปล่อย|คิด|เหมา|สอย|สมัคร|เช่า|(?<!ทั้ง|โ)หมด|ลงทุน|ต้อง|อยาก|เริ่ม/u;
const THING = new RegExp(`^${THINGS}`, "u");
/** "เสื้อยืดขาย 250 บาท" sells the shirt; a longer row of words may name who sells it. */
const sells = (own: string) => EMPTY.test(own) || /นี้$/u.test(own) || THING.test(own) && own.replace(THING, "").length <= 10;
const EMPTY = /^(?:เฉพาะ|ของ|เรา|ทาง|ช่วง|ส่วน|พร้อม|(?:สั่ง)?ซื้อได้|จัดไป|รับไปเลย|รับเลย|คุณ|ลูกค้า|ไลฟ์|สด|พบกับ|ออนไลน์|ในตะกร้า|หน้าเว็บ|วันเดียว|สินค้า|มี|flash|จับจองได้)*$/u;

/** What a line says once the harmless words are out of the way; "|" stands between phrases. */
function plainWords(text: string): string {
  const joined = text.toLowerCase().replace(/\u200b/gu, "").replace(/[()"'“”‘’,;!…]+|(?<=\s)[-–—](?=\s)/gu, " ").trim().replace(/\s+/gu, "|");
  const words = (/^\s/u.test(text) && joined ? "|" : "") + joined.replace(/\|?([0-9๐-๙][0-9๐-๙.%]*)\|?/gu, "$1").replace(/\|*ๆ/gu, "ๆ") + (/\s$/u.test(text) && joined ? "|" : "");
  return words
    .replace(new RegExp(`(?:ซื้อ)?[0-9๐-๙]+(?:${ITEM})?\\|?(?:แถม(?:ฟรี)?|ฟรี|\\+)\\|?[0-9๐-๙]+(?:(?:${ITEM})(?!ละ))?`, "gu"), "โปร")
    .replace(/รับ(?=ทำ|สอน|ออกแบบ|จัด|สร้าง|ติดตั้ง|ซ่อม|เขียน|ถ่าย|ตัด|ผลิต|พิมพ์|ล้าง|ดูแล|แปล)/gu, "")
    .replace(/(?<!ค่า|เงิน|มัด)จอง[^|0-9¤]{0,14}\|?เหลือ/gu, "¤")
    .replace(/(?:ช่วย)?ลด(?=ริ้ว|เลือน|สิว|น้ำหนัก|ไขมัน|รอย|ความ|กลิ่น|พุง|หุ่น|อาการ|ปวด|บวม|ผม|ฝ้า|กระ(?!หน่ำ)|ผด|ผื่น|เสียง|เหงื่อ|หย่อน|แรงกระแทก|แรงดัน|ฝุ่น|โลกร้อน|เครียด|ไข้|เหนื่อย|เมื่อย|น้ำตาล|แคล|เค็ม|หวาน|พลาสติก|ขยะ|สัดส่วน|หน้า|มัน|คัน|อักเสบ|แดง|ร้อน|อุณหภูมิ|เชื้อ|คราบ|เวลา|การ|ผิว|เซลลูไล|จุด|ต้นขา|ระคาย|แสบ|ถุงใต้ตา|หมอง|ควัน|สาร)/gu, "")
    .replace(/(?:ส่ง|จัดส่ง)ฟรี|ฟรี(?:ค่า)?(?:จัด)?ส่ง|พร้อม(?:จัด)?ส่ง|free\|?shipping|(?:คุ้ม|คุณ|เลอ|ล้ำ)ค่า|เก็บ(?:เงิน)?ปลายทางได้|รับประกัน|ประกันศูนย์|(?:ยัง)?ไม่(?:ได้)?รวม(?:ค่า)?(?:จัด)?ส่ง|(?:ไม่|ไร้)แพง(?!เกิน)/gu, found => /แพง/u.test(found) ? "ไม่แพง" : "")
    .replace(/(?:(?:ยัง)?ไม่(?:ได้)?|ก่อน)(?:รวม)?\|?(?:ค่า)?\|?(?:vat|แวต|ภาษี)(?:มูลค่าเพิ่ม)?/gu, "✗")
    .replace(/(?<!ยอด|ขาย|ได้)รวม\|?(?:ค่า)?\|?(?:vat|แวต|ภาษี(?:มูลค่าเพิ่ม)?|(?:จัด)?ส่ง)(?:\|?[0-9.]+%|\||แล้ว|ด้วย|เรียบร้อย|ทั่วไทย|ทั่วประเทศ|ทั้งหมด)*/gu, "Σ")
    .replace(/(?:ราคา)?หลัง(?:หัก)?\|?(?:ส่วน)?ลด(?:ราคา|แล้ว|เหลือ|\|)*|ราคา(?:ที่)?ลดแล้ว(?:เหลือ)?/gu, "¤")
    .replace(/(?:ลด|หั่น|หลุด)(?:(?!ค่า|หนี้|ดอก|ภาษี|งบ|ทุน|ราย|ผ่อน|เงิน)[^¤|]){0,16}\|?(?:เหลือ|เป็น(?!เงิน|จำนวน|มูลค่า|พิเศษ)|อยู่ที่)/gu, "¤")
    .replace(/(?:ส่วน)?ลด(?:สูงสุด|ถึง|ทันที|ให้|เลย|ราคา|อีก|เพิ่ม|ทั้งร้าน|\|)*[0-9๐-๙.]+(?:%|เปอร์เซ็นต์)/gu, "‰");
}

const ASKED = new RegExp(`^\\|?(?:อยู่|จริง|ใช่|ถูก(?:ต้อง)?|แพง)*\\|?(?:เหรอ|หรอ|ไหม|มั้ย|หรือ(?:เปล่า|ไม่|ยัง)|รึเปล่า|ปะ|[?？])|^\\|?(?:ไม่ใช่(?!\\|?(?:แค่|เพียง|ราคา|[0-9๐-๙]|${WORD}))|ผิด|ไม่จริง|แพง(?:ไป|เกิน|มาก)|เกินไป|ไม่ไหว|มาก่อน|มาตลอด)`, "u");
const PART = new RegExp(`^\\|?(?:บาท)?(?:(?:/|ต่อ|ทุก|per|a(?=\\|))\\|?(?:ห้อง|คน)?(?:/|\\|?ต่อ)?\\|?(?:${TIME}|บิล|ออ|(?:month|year|week|day)(?![a-z]))|(?:month|week|year)ly|ขึ้นไป|กว่า|แรก|(?:ไปจน)?ถึง(?=$|[|0-9๐-๙])|[-–—~]|(?:${TIME})(?:แรก|ละ)(?!ฟรี)|(?:เป็น|คือ|เฉพาะ)?(?:มัดจำ|เงินดาวน์|ดาวน์|เงินจอง|ค่ามัดจำ|ค่าจอง|ค่าส่ง(?!ฟรี))$|✗|ไม่รวม(?:vat|ภาษี)|(?:\\+|บวก)(?:vat|ภาษี)|เฉพาะ(?:สมาชิก|นักเรียน|นักศึกษา|ลูกค้า|ผู้)|สำหรับ(?:สมาชิก|นักเรียน|นักศึกษา|เด็ก|ลูกค้า|ไซ[ซส]์|รุ่น|ผู้|คนที่|ชุด)|[0-9๐-๙]{1,2}\\|?สตางค์)|(?:^|\\|)(?:ส่วน|ยอด)?ที่เหลือ(?=$|\\||[0-9]|ผ่อน|จ่าย|โอน|ชำระ|อีก|ค่อย)`, "u");
/** "99 บาท เมื่อซื้อครบ": an amount with a condition. "ถ้าซื้อ 3 ตัวเหลือ 900 บาท" on the next line is an offer of its own. */
const WHEN = /^\|?(?:บาท)?(?:ต่อ?เมื่อ|เมื่อ|ถ้า|หาก|กรณี)(?:คุณ)?(?:ซื้อ|สั่ง|ครบ|ใช้|สมัคร|โอน|ชำระ|จ่าย|เป็น|จอง|รับ)/u;
const TAKEN = /^\|?(?:off(?![a-z])|ลด(?!เหลือ|(?:ลง|มา|ราคา)*(?:เหลือ|จาก)|แล้ว|[|]|$)|ส่วนลด|คืน(?!สินค้า)|cashback|discount)/u;
/** "แค่ 300 บาท ก็ส่งฟรี" is what has to be spent, not what a thing costs. */
const SPENT = /^\|?(?:ก็(?!เป็นเจ้าของ|ซื้อ|จัด|ได้(?!ส่วนลด|ลด|เลย$)|สวย|อร่อย|อิ่ม)|(?:ได้|รับ)(?:รับ|เลย)*(?:ส่วนลด|โค้ด|คูปอง|สิทธิ์)|ได้$|ได้ส่ง|(?:ได้|มี)?กำไร)/u;

export type MoneyContext = {
  /** What the amount before this one was. */
  last?: MoneyUse;
  /** Whether a price was said before. */
  priced?: boolean;
  /** Whether the rest of the script sells something. */
  sale?: boolean;
};
export function moneyUse(before: string, after = "", { last, priced = false, sale = false }: MoneyContext = {}): MoneyUse {
  const words = plainWords(before), next = after.toLowerCase().replace(/ส่งฟรี/gu, "‹");
  const tail = plainWords(next).replace(/‹/gu, "ส่งฟรี"), rest = plainWords(next.split("\n")[0]);
  let run = LEAD.exec(words.slice(-240))?.[0] ?? "";
  // "ไม่ใช่ราคาวันนี้ | วันนี้ราคา": the last of two clauses about a price is the one of the amount.
  const again = run.lastIndexOf("|");
  if (again > 0 && run.slice(again).includes("ราคา") && run.slice(0, again).includes("ราคา")) run = run.slice(again + 1);
  const lead = words.slice(0, words.length - run.length).replace(/Σ/u.test(run) ? /✗$/u : /$^/u, ""), at = lead.lastIndexOf("|") + 1;
  // The words of this phrase, and the phrases heard before it.
  const own = lead.slice(at), far = lead.slice(0, at).replace(/\|$/u, "");
  const phrase = own + run.replace(/^\|+/u, "").split("|")[0];
  if (TAKEN.test(rest)) return "off";
  if (ASKED.test(tail)) return "other";
  if (PART.test(tail) || WHEN.test(rest) || WHEN.test(tail) && !/เหลือ|ลด/u.test(tail)) return "aside";

  const cues = new Set<string>();
  let order = "";
  for (const { groups } of run.matchAll(TOKEN)) for (const name in groups) if (groups[name] !== undefined) { cues.add(name); order = name === "was" ? "was" : /now|left|net|all/u.test(name) ? "now" : order; }
  const has = (...names: string[]) => names.some(name => cues.has(name));
  const stop = blocked(phrase) ?? find(NEAR, phrase) ?? ((!has("rate") || /ซื้อ|สั่ง|ครบ|ตั้งแต่/u.test(phrase)) && new RegExp(`(?<!(?:เซ็ต|เซต|ชุด|แพ็[กค]|กล่อง|โหล|ถุง|มี|บรรจุ|ครบ|ทั้ง|รวม|ละ)(?:นี้)?\\|?)${MANY}(?:${ITEM})\\|?$`, "u").test(lead) ? "aside" : undefined);
  const other = others.test(far) ? "other" as const : undefined, heard = far.slice(far.lastIndexOf("|") + 1);
  if (order === "was") return stop && stop !== "off" ? stop : other ?? "old";
  if (stop) return stop;
  // "เมื่อก่อนข้าวจานละ 20 บาท" is about another time.
  if (/(?:เมื่อ|แต่)ก่อน|(?<=^|\|)เดิม|แต่เดิม/u.test(own)) return "other";
  const spoken = has("only", "now", "net", "left", "all");
  if (has("price")) {
    const named = other ?? (NAMES.test(heard) ? blocked(heard) ?? "other" : undefined);
    if (named) return named;
    return spoken ? "final" : /‰/u.test(lead + run) ? "unknown" : "price";
  }
  if (has("all")) return other ?? "final";
  const earlier = blocked(far) ?? (NAMES.test(heard) ? find(NEAR, heard) ?? "other" : undefined);
  if (earlier) return earlier;
  const known = last === "old" || last === "price" || last === "final", cut = known || last === "off" || last === "spared" || /‰/u.test(lead + run);
  const sure = EMPTY.test(own) || THING.test(own) && !DOING.test(own), named = sure || !DOING.test(own) && !/^ร้าน/u.test(own);
  if (SPENT.test(tail)) return "unknown";
  if (has("net")) return "final";
  if (has("sum")) return (known || priced) && sure ? "final" : "unknown";
  if (has("item", "rate") && named) return has("only", "now", "left") ? "final" : "price";
  if (has("head")) return /^(?:บุฟเฟต์|ทัวร์|ตั๋ว|บัตร|คอร์ส|คลาส)/u.test(own) && named ? "price" : "unknown";
  if (!sure) return "unknown";
  if (has("left")) return cut || has("now", "only") && sale ? "final" : "unknown";
  if (has("pay")) return has("only") || cut || /จริง|สุทธิ/u.test(run) ? "final" : "unknown";
  if (has("only")) return "final";
  if (has("sell") && !sells(own)) return "unknown";
  if (has("sell", "every", "own", "start")) return has("now") ? "final" : "price";
  if (has("now")) return known || last === "other" || !last && sale ? "final" : "unknown";
  if (has("ours")) return known || last === "other" ? "price" : "unknown";
  return !words && /^\|?(?:เท่านั้น|ขาดตัว|ถ้วน|\/?(?:ต่อ)?\|?(?:ชิ้น|ตัว|กล่อง|ขวด|ใบ|อัน)|only)/u.test(tail) ? "price" : "unknown";
}

type Said = { text: string; bare?: string; use: MoneyUse; value: number; to: number; words: string };
/** A price without its unit: "ลดเหลือ 890 จาก 1,290 บาท". */
const BARE = new RegExp(`(?<![0-9๐-๙,.a-z])${DIGITS}(?=\\s*(?:$|จาก|เท่านั้น|\\())`, "giu");
const SELLS = /ราคา|โปร|ลด|ปกติ|ตะกร้า|สั่งซื้อ|สั่งเลย|ส่งฟรี|ทัก(?:แช|มา|เลย|อิน)|ซื้อ|จำนวนจำกัด|สินค้า|(?<![a-z])sale/u;

/** Every amount of the script with what it is, line by line. */
function readMoney(lines: readonly string[]): Said[][] {
  const sale = SELLS.test(lines.join(" "));
  let last: MoneyUse | undefined, open: string[] = [], priced = false;
  const all = lines.map((line, i) => {
    const said: Said[] = [], money = spokenMoney(line);
    const amounts = [...money.map(({ text, index }) => ({ text, index, bare: false })), ...[...line.matchAll(BARE)]
      .filter(({ index, 0: text }) => valueOf(text) >= 10 && !money.some(one => index < one.index + one.text.length && index + text.length > one.index))
      .map(({ index, 0: text }) => ({ text, index, bare: true }))].sort((a, b) => a.index - b.index);
    let from = 0;
    for (const [k, { text, index, bare }] of amounts.entries()) {
      const to = index + text.length, words = line.slice(from, index), before = [...open, words].join("\n");
      const rest = line.slice(to, amounts[k + 1]?.index), after = k + 1 < amounts.length ? rest : `${rest}\n${lines[i + 1] ?? ""}`;
      let use = moneyUse(before, after, { last, priced, sale });
      const value = valueOf(text), previous = said.at(-1) ?? undefined;
      // Half a number: "ราคาสองพัน" and "ห้าร้อยบาท" on two lines.
      if (!before.slice(-words.length || undefined).trim() && !from && new RegExp(`(?:${BIG})\\s*$`, "u").test(lines[i - 1] ?? "")
        || !words.trim() && new RegExp(`^(?:${BIG})`, "u").test(text) && new RegExp(`(?:[0-9๐-๙]|${WORD})\\s*$`, "u").test(from ? "" : lines[i - 1] ?? "")
        || (use === "final" || use === "price") && !value && !/[-–—]|ถึง/u.test(text)) use = "unknown";
      if (bare && (use === "unknown" || use === "aside" || use === "other" || use === "off" || use === "spared")) continue;
      // "จาก 500 บาท เป็น 5,000 บาท" is growth.
      if (use === "unknown" && previous?.use === "old" && /^\s*เป็น\s*(?:เพียง|แค่)?\s*$/u.test(words) && value < previous.value) use = "final";
      const start = /เริ่ม(?:ต้น)?(?=(?:ที่|เพียง|แค่|\s)*$)/u.exec(words)?.[0];
      said.push({ text: bare ? "" : start ? `${start} ${text}` : text, ...(bare ? { bare: text } : {}), use, value, to, words });
      open = []; from = to; last = use; priced ||= use === "price" || use === "final";
    }
    open = [...open, line.slice(from)].slice(-4);
    return said;
  });
  // "ลดเหลือ 890 จาก 1,290 บาท": the unit is said once, for both.
  const row = all.flat();
  // "คอร์สนี้ 1,500 บาท | จากราคาปกติ 3,000 บาท": what stands against a higher former price is the price.
  for (const [i, one] of row.entries()) {
    const next = row[i + 1];
    if (one.use === "unknown" && one.text && next?.use === "old" && next.value > one.value && /^\s*\(?\s*(?:ลด(?:ราคา)?(?:มา|ลง)?)?จาก/u.test(next.words) && !DOING.test(plainWords(one.words)) && !blocked(plainWords(one.words))) one.use = "final";
  }
  for (const [i, one] of row.entries()) if (one.bare && (one.use === "final" || one.use === "price") && [row[i - 1], row[i + 1]].some(near => near?.use === "old" && near.text)) one.text = one.bare;
  return all;
}

/** Words that look back on a cut that is already in the price. */
const SPARED = /ลด(?:ราคา)?(?:ไป|ตั้ง|มา)(?!อีก|เพิ่ม)/u;
type Price = { text: string; use: "final" | "price" | "old"; value: number };
/** The one amount a line gives as its price. `null`: the line leaves the price open. */
function priceIn(line: string, said: readonly Said[]): Price | null | undefined {
  let now: Price | undefined, old: Price | undefined, open = false, two = false, cut = false;
  for (const { text, use, value, to } of said) {
    if (use === "final" || use === "price") {
      if (now && now.text !== text && (use === "price" || now.use === "final" && !/รวม/u.test(line))) two = true;
      if (use === "final") open = false;
      else if (cut) open = true;
      now = { text, use, value };
    } else if (use === "old") old = { text, use, value };
    else if (use === "off") { cut = true; if (now && !(now.use === "final" && SPARED.test(line.slice(0, to)))) open = true; }
    else if (use === "unknown" && now?.use !== "final") open = true;
  }
  if (now) return two || open || !now.text ? null : now;
  return open || cut ? null : old?.text ? old : undefined;
}

export type PriceTag = { amount: string; sign: string };
/**
 * What the price tag of a card says while each line is heard. Only a line that clearly says
 * what the buyer pays puts an amount on it; a fee, a saving, a deposit or another shop's price
 * changes nothing, and words that leave the price open take the amount away.
 */
export function priceTags(lines: readonly string[]): PriceTag[] {
  let standing: Price | undefined, several = false, cut = false, vague = false;
  const money = readMoney(lines);
  return lines.map((line, i) => {
    const said = money[i], price = priceIn(line, said), paid = standing && standing.use !== "old";
    if (price && price.use !== "old") {
      const other = paid && standing!.text !== price.text && price.use === "price";
      // A plain price after "วันนี้เหลือ 890 บาท" may be the one from before the cut.
      standing = other && standing!.use === "final" && !(price.value < standing!.value) || cut && price.use === "price" ? undefined : price;
      several = Boolean(other);
    } else if (price === null) standing = paid && standing!.use === "final" && said.every(({ use }) => use === "off") && SPARED.test(line) ? standing : undefined;
    // "ลด 50% | จากราคา 1,000 บาท": the old price is not the one to pay.
    else if (price) standing = paid ? standing : vague || cut || /ลด|ฟรี|‰/u.test(plainWords(`${said.length && i && !money[i - 1].length ? lines[i - 1] : ""} ${line}`).replace(/ก่อนลด/gu, "")) ? undefined : price;
    else if (!paid) standing = undefined;
    else if (!said.length) {
      const words = plainWords(line);
      if (several || /ลด|โค้ด|คูปอง|‰|¤/u.test(words) && (standing!.use === "price" || /อีก|เพิ่ม|โค้ด/u.test(line)) || /(?<!แถม|ของ|รับ|ค่า)ฟรี(?!ค่า|ของ|ถุง)/u.test(words)) standing = undefined;
    }
    vague = !(price && price.use !== "old") && (vague || said.some(({ use }) => use === "unknown"));
    cut = said.length ? said.at(-1)!.use === "off" : cut;
    return { amount: standing?.text ?? "", sign: currencySign(standing?.text || line, lines) };
  });
}
