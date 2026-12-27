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
const DIGITS = "[0-9๐-๙][0-9๐-๙,]*(?:\\.[0-9๐-๙]+)?";
const COUNT = `(?:${DIGITS}|(?:ศูนย์|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|เอ็ด|ยี่|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน){1,18})`;
const AMOUNT = new RegExp(
  `(?<![0-9๐-๙,.])(?:(?<![a-z])(${CURRENCIES.map(([, before]) => before).join("|")})\\s*)?(${COUNT}(?:\\s*(?:[-–—]|ถึง)\\s*${COUNT})?(?:\\s*(?:ร้อย|พัน|หมื่น|แสน|ล้าน))?)(?:\\s*(${CURRENCIES.map(([, , after]) => after).join("|")}))?`,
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

/**
 * What an amount is, from the words around it. `final` is surely what the buyer pays,
 * `price` a plain price, `old` the price before a cut, `off` what a cut takes away.
 */
export type MoneyUse = "final" | "price" | "old" | "off" | "aside" | "other" | "unknown";
const ITEM = "ตัว|ชิ้น|อัน|ชุด|คู่|กล่อง|รุ่น|เล่ม|ใบ|เซ็ต|เซต|แก้ว|จาน|ชาม|ถุง|ขวด|แพ็[กค]|แผ่น|ผืน|ดอก|ต้น|ลูก|เม็ด|ซอง|หลอด|กระปุก|กระป๋อง|เครื่อง|คัน|เส้น|วง|ก้อน|ไม้|ที่|คน|หัว|กิโล|ขีด|โหล|ห่อ|มัด|ช่อ|หน้า|คอร์ส|เมนู";
const TIME = "วัน|เดือน|ปี|สัปดาห์|อาทิตย์|ชั่วโมง|ชม\\.?|นาที|งวด|คืน|ครั้ง";
const CUES: readonly (readonly [MoneyUse | "now" | "skip", string])[] = [
  ["aside", "ไม่(?:ใช่|ต้อง|ได้|ถึง|เกิน|มี|เคย|เหลือ)(?:แค่|เพียง|จ่าย|ราคา|ขาย|เสีย|ลด|เหลือ|เต็ม|ค่า)*"],
  ["final", "(?:ลด|หั่น|ปรับ|หลุด)(?:ราคา)?(?:แล้ว|ลง|มา|ให้|จน|กัน)*(?:เหลือ|เป็น(?!เงิน)|อยู่ที่)|(?:ราคา)?หลัง(?:หัก)?(?:ส่วน)?ลด(?:แล้ว|ราคา)*|ราคา(?:ที่)?ลดแล้ว"],
  ["other", "(?:คง|ยอด|เงิน|ที่|ส่วน)เหลือ|เหลือ(?:เงิน|เก็บ|อีก|ใช้|กำไร|ทุน)"],
  ["final", "เหลือ|จ่าย(?:เงิน|จริง)?(?:ที่|ใน)?(?:ราคา)?(?:แค่|เพียง)|ราคา(?:พิเศษ|โปร(?:โมชั่น|โมชัน)?|สุทธิ|เน็ต)|สุทธิ"],
  ["off", "(?:ส่วน)?ลด(?:ราคา)?(?:เพิ่ม|อีก|ให้|ได้|ทันที|ไป|เป็นเงิน)*|ราคาลด|หัก|ถูก(?:ลง|กว่า(?:ราคา)?(?:เดิม|ปกติ|เต็ม|ตลาด|(?:ที่|ร้าน)อื่น)?)|ประหยัด|เซฟ|คืนเงิน|เงินคืน|แคชแบ็?[กค]|(?<![a-z])(?:cashback|discount|off|save)(?![a-z])"],
  ["price", "รวม(?:ค่า)?(?:จัด)?ส่ง(?:แล้ว|ฟรี)*|ราคา(?:ค่า)?(?:ส่ง|ปลีก)"],
  ["now", "พร้อม(?:จัด)?ส่ง"],
  ["skip", `ส่ง(?:ฟรี|ตรง|ทั่ว|ถึง)|(?:คุ้ม|คุณ)ค่า|แถม(?:ฟรี)?[0-9๐-๙]+(?:${ITEM})?`],
  ["other", "(?:ขึ้น|เพิ่ม|บวก|ต่อ)ราคา|ต่อรอง|แพง(?:กว่า|ขึ้น)|(?:ต่าง|ห่าง)(?:กัน)?"],
  ["aside", "จ่าย(?:ก่อน|งวด|ครั้งแรก|ล่วงหน้า|เพิ่ม|อีก|ค่า)|ค่า|ภาษี|(?<![a-z])vat(?![a-z])|ส่ง|บวก|เพิ่ม|อีก"],
  ["price", `ทุก(?:ชิ้น|ตัว|อัน|ใบ|คู่|เล่ม|แก้ว|จาน|กล่อง|อย่าง|แบบ|สี|ไซ[ซส]์|รายการ|เมนู)`],
  ["aside", "ครบ|ขั้นต่ำ|เกิน|ตั้งแต่|(?:มาก|น้อย|ต่ำ)กว่า|ทุก"],
  ["off", "คูปอง|โค้?ด|โค๊ด|(?<![a-z])(?:code|coupon|voucher)(?![a-z])|บัตรกำนัล"],
  ["aside", "แจก|เครดิต|พอยต์|แต้ม|แถม|มูลค่า|รางวัล|ทิป"],
  ["aside", `มัดจำ|ดาวน์|จอง|ผ่อน|งวด|(?:${TIME})ละ|ราย(?:วัน|เดือน|ปี|สัปดาห์)|แบ่งจ่าย`],
  ["old", "(?:จาก)?(?:ราคา)?(?:ปกติ|เดิม|เต็ม|ก่อนลด|ป้าย|เก่า)(?:แล้ว|เต็ม)?|จาก(?:ราคา|(?=$))|เคย|(?:แต่|เมื่อ)ก่อน|ก่อนหน้า(?:นี้)?"],
  ["other", "(?:ร้าน|ที่|เจ้า|คน|แบรนด์|ยี่ห้อ)อื่น|คู่แข่ง|(?:ท้อง|ราคา)?ตลาด|ทั่วไป|ข้างนอก|ในห้าง|ถ้า|หาก|สมมติ|(?:ใคร|นึก|คิด)ว่า"],
  ["other", "ยอด(?:ขาย|เข้า|โอน|รวม|เงิน)?|ขาย(?:ได้|ไป|ดี)|รายได้|กำไร|ขาดทุน|(?:ต้น|ลง)ทุน|งบ|เงินเดือน|เก็บ|ออม|โอน|เติม|กู้|หนี้|ยืม|ได้เงิน|(?:ประ)?มาณ|เกือบ|(?<!เรื่อง)ราว|หลัก|สัก|(?<!ซื้อ|เจ้าของ)(?:ใช้|มี|เสีย|ได้|รับ|ขาด)(?:เงิน)?(?=(?:แค่|เพียง|อยู่|ไป|ถึง|มา)*$)"],
  ["price", `ราคา|ขาย|จำหน่าย|จ่าย(?:เงิน)?|เริ่ม(?:ต้น|ที่|เพียง|แค่)|เป็นเจ้าของ|(?:${ITEM})(?:ละ|นี้|เดียว)|[0-9๐-๙](?!คน|หน้า|หัว)(?:${ITEM})(?=$)`],
  ["now", "แค่|เพียง|วันนี้|ตอนนี้|ไลฟ์นี้|รอบนี้|เดือนนี้|พิเศษ|โปร|เป็น|(?<![a-z])(?:sale|only|now|just|price)(?![a-z])"],
];
const LATER = new RegExp(`^(?:(?:/|ต่อ|ทุก)(?:${TIME})|ขึ้นไป|กว่า|ต่อบิล|ต่อออ|(?:จริง)?(?:เหรอ|หรอ|ไหม|มั้ย|หรือเปล่า|[?？]))`, "u");
const CUE = new RegExp(CUES.map(([, words], i) => `(?<c${i}>${words})`).join("|"), "giu");

export function moneyUse(before: string, after = ""): MoneyUse {
  let use: MoneyUse = "unknown", now = false;
  for (const { groups } of before.replace(/\s+/gu, "").matchAll(CUE)) {
    const cue = CUES[Number(Object.keys(groups!).find(name => groups![name] !== undefined)!.slice(1))][0];
    if (cue === "now") now = true;
    // "ปกติร้านเราขาย 590 บาท" stays the old price, "ร้านอื่นขาย" somebody else's.
    else if (cue !== "skip" && (cue !== "price" || use !== "old" && use !== "other")) use = cue;
  }
  const next = after.replace(/\s+/gu, "");
  if (/^(?:off(?![a-z])|ลด(?!เหลือ|ราคาเหลือ|จาก|แล้ว)|ส่วนลด|คืน)/iu.test(next)) return "off";
  if (LATER.test(next)) return "aside";
  if (use === "unknown") return now ? "final" : /^(?:เท่านั้น|ขาดตัว|ถ้วน|เอง|บาทเดียว)/u.test(next) ? "price" : "unknown";
  return use === "price" && now ? "final" : use;
}

type Said = { text: string; use: MoneyUse };
function moneyIn(line: string, previous: string): Said[] {
  const found = spokenMoney(line);
  const earlier = spokenMoney(previous).at(-1), tail = earlier ? previous.slice(earlier.index + earlier.text.length) : previous;
  return found.map(({ text, index }, i) => {
    const last = found[i - 1], from = last ? last.index + last.text.length : 0;
    const before = line.slice(from, index), next = found[i + 1];
    const after = line.slice(index + text.length, next?.index), own = moneyUse(before, after);
    // "วันนี้เหลือ" and "890 บาท" can be two lines of one sentence, and so can "ลดราคา" and "แค่ 50 บาท".
    const use = i || !tail ? own : !before.trim() ? moneyUse(tail, after) : own === "final" && moneyUse(tail) === "off" && !/เหลือ|จ่าย|ราคา/u.test(before) ? "off" : own;
    const start = /เริ่ม(?:ต้น|ที่)\s*$/u.exec(before)?.[0] ?? "";
    return { text: start + text, use };
  });
}

/** Words that look back on a cut that is already in the price. */
const SPARED = /ประหยัด|เซฟ|ถูก(?:ลง|กว่า)|ลด(?:ราคา)?(?:ไป|ตั้ง|มา)/u;
/** The one amount a line gives as its price, when it is clear. */
function priceIn(line: string, said: readonly Said[]): { text: string; use: "final" | "price" | "old" } | undefined {
  const of = (use: MoneyUse) => [...new Set(said.filter(money => money.use === use).map(({ text }) => text))];
  const [final, price, old] = [of("final"), of("price"), of("old")];
  const less = said.some(money => money.use === "off");
  if (final.length) {
    const at = said.findLastIndex(({ use }) => use === "final");
    const cut = said.slice(at + 1).some(({ use }) => use === "off") && !SPARED.test(line.slice(line.lastIndexOf(final[0])));
    return final.length === 1 && !cut ? { text: final[0], use: "final" } : undefined;
  }
  if (less || of("unknown").length) return;
  if (price.length) return price.length === 1 && !/ลด|โค้ด|คูปอง/u.test(line) ? { text: price[0], use: "price" } : undefined;
  return old.length === 1 ? { text: old[0], use: "old" } : undefined;
}

export type PriceTag = { amount: string; sign: string };
/**
 * What the price tag of a card says while each line is heard: the amount to pay as soon as a
 * line gives it, and no amount when the words leave it open. A discount, a fee, a deposit or
 * "ครบ 500 บาท" is not a price.
 */
export function priceTags(lines: readonly string[]): PriceTag[] {
  let standing: ReturnType<typeof priceIn>;
  return lines.map((line, i) => {
    const said = moneyIn(line, lines[i - 1] ?? ""), price = priceIn(line, said);
    if (price) standing = price;
    else {
      const uses = new Set(said.map(({ use }) => use));
      const open = said.length
        // Only a fee or a condition: the price that was said still holds.
        ? [...uses].some(use => use !== "aside") && !(standing?.use === "final" && uses.size === 1 && uses.has("off") && SPARED.test(line))
        : standing?.use === "price" && /ลด|โค้ด|คูปอง/u.test(line) || /(?<!ส่ง|แถม|ของ)ฟรี/u.test(line);
      if (open || standing?.use === "old") standing = undefined;
    }
    return { amount: standing?.text ?? "", sign: currencySign(standing?.text ?? line, lines) };
  });
}
