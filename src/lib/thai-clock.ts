export type SpokenClock = { text: string; index: number; hour: number; minute: number };

const WORDS = ["ศูนย์", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า", "สิบ", "สิบเอ็ด", "สิบสอง"];
const N = String.raw`(?:[0-9๐-๙]{1,2}|สิบเอ็ด|สิบสอง|${WORDS.slice(1, 11).join("|")})`;
const NOT_COUNTED = String.raw`(?!\s*(?:คน|ครั้ง|ลูก|แต้ม|หน้า|ที|ชั่วโมง))`;
const CLOCKS: [RegExp, (n: number, half: number) => [number, number] | null][] = [
  [new RegExp(String.raw`(${N})\s*ทุ่ม(?!เท|ทุน|งบ|เงิน|สุด)(ตรง|ครึ่ง)?`, "u"), (n, half) => n >= 1 && n <= 6 ? [(18 + n) % 24, half] : null],
  [new RegExp(String.raw`บ่าย\s*(${N})(?:\s*โมง)?(ตรง|ครึ่ง)?${NOT_COUNTED}`, "u"), (n, half) => n >= 1 && n <= 5 ? [12 + n, half] : null],
  [new RegExp(String.raw`(${N})\s*โมงเย็น(ตรง|ครึ่ง)?`, "u"), (n, half) => n >= 3 && n <= 6 ? [12 + n, half] : null],
  [new RegExp(String.raw`(${N})\s*โมง(?:เช้า)?(ตรง|ครึ่ง)?(?!เย็น)`, "u"), (n, half) => n >= 6 && n <= 11 ? [n, half] : null],
  [new RegExp(String.raw`ตี\s*(${N})(ตรง|ครึ่ง)?${NOT_COUNTED}`, "u"), (n, half) => n >= 1 && n <= 5 ? [n, half] : null],
];
const digits = (s: string) => Number(s.replace(/[๐-๙]/gu, d => String("๐๑๒๓๔๕๖๗๘๙".indexOf(d))));

/** A time of day said in a Thai phrase, as people say it (สองทุ่ม, บ่ายสาม, 18.30 น.). */
export function spokenClock(text: string): SpokenClock | null {
  const written = /(?:เวลา\s*)?([0-9๐-๙]{1,2})[.:]([0-9๐-๙]{2})\s*(?:น\.|น(?![ก-๙])|นาฬิกา)|เวลา\s*([0-9๐-๙]{1,2})[.:]([0-9๐-๙]{2})(?![0-9๐-๙])/u.exec(text);
  if (written) {
    const hour = digits(written[1] ?? written[3]);
    const minute = digits(written[2] ?? written[4]);
    if (hour < 24 && minute < 60) return { text: written[0], index: written.index, hour, minute };
  }
  for (const [pattern, read] of CLOCKS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const value = WORDS.includes(match[1]) ? WORDS.indexOf(match[1]) : digits(match[1]);
    const time = read(value, match[2] === "ครึ่ง" ? 30 : 0);
    if (time) return { text: match[0].trim(), index: match.index, hour: time[0], minute: time[1] };
  }
  const plain = /เที่ยงคืน|บ่ายโมง|เที่ยง(?:วัน|ตรง|ครึ่ง)?(?!ธรรม|แท้)/u.exec(text);
  if (!plain) return null;
  const hour = plain[0] === "เที่ยงคืน" ? 0 : plain[0] === "บ่ายโมง" ? 13 : 12;
  return { text: plain[0], index: plain.index, hour, minute: plain[0].endsWith("ครึ่ง") ? 30 : 0 };
}
