/** What the new home page says and shows, as plain data: the stories of section 1, the questions, the dates. */
import type { ProofNumber } from "@/lib/proof-numbers";

export const MCP_URL = "https://studio.heroaiengine.com/api/mcp";
export const TRY = "ทดลองใช้ฟรี 7 วัน";

// ── Section 1: a script and its clip ────────────────────────────────────────

/** A few words as the subtitle shows them. `raw` keeps the space around them, as they stand on the paper. */
export interface Card { raw: string; text: string; start: number }
export interface Sentence { cards: Card[]; start: number; end: number; long: boolean }
export interface Story { name: string; poster: string; film: string; strip: string; rest: number; sentences: Sentence[] }

/** `|` cuts a sentence into subtitle cards; each card stays as long as it has letters. */
export function sentences(...given: [text: string, end: number][]): Sentence[] {
  let start = 0;
  return given.map(([text, end]) => {
    const together = text.replace(/(ค\.ศ\.|ไม่ถึง|แค่) (?=\d)/g, "$1\u00a0").replace(/(\d) (?=นาที)/g, "$1\u00a0");
    const parts = together.split("|");
    const letters = parts.reduce((sum, part) => sum + part.trim().length, 0);
    let at = start;
    const cards = parts.map((raw) => {
      const card = { raw, text: raw.trim(), start: at };
      at += (end - start) * card.text.length / letters;
      return card;
    });
    const sentence = { cards, start, end, long: text.length > 54 };
    start = end;
    return sentence;
  });
}

const story = (name: string, file: string, rest: number, ...lines: [string, number][]): Story => ({
  name, rest, sentences: sentences(...lines),
  film: `/home/clips/${file}.mp4`,
  poster: `/home/clips/${file}${file === "ayutthaya" ? "-rest" : ""}.webp`,
  strip: `/home/art/film-${file}.webp`,
});

export const STORIES: readonly Story[] = [
  story("เมืองเก่า", "ayutthaya", 3, ["ค.ศ. 1511 |โปรตุเกสเข้ามา|เปิดประตูการค้า|ทางทะเล", 2.9], ["เชื่อมอยุธยากับ|อินเดีย จีน ญี่ปุ่น |และโลกอิสลาม", 6.3]),
  story("ขายของ", "unboxing", 0, ["แกะกล่องของดี|บนโต๊ะทำงาน", 1.6], ["แกะไวใน|ไม่ถึง 2 นาที", 2.95], ["จัดเสร็จ |โต๊ะโล่งขึ้นทันที", 5.63]),
  story("ดราม่า", "rainy-chat", 3, ["ข้อความเดียว|ในคืนฝนตก |เปลี่ยนทุกอย่าง", 1.8], ["เราเงียบใส่กัน|มาสามปี", 2.95], ["แค่ยอมรับฟัง|สิบนาที |ชีวิตก็ไม่เหมือนเดิม", 5.63]),
  story("การเงิน", "first-100k", 0, ["เงินเดือนน้อย |ก็เก็บแสนแรกได้", 1.6], ["หักเก็บอัตโนมัติ|ก่อนใช้ทุกเดือน", 2.95], ["เริ่มแค่ 15% |ตั้งแต่วันเงินเข้า", 5.63]),
  story("คาเฟ่", "coffee-comic", 3.2, ["กาแฟดริปแก้วนี้|ขมไปไหมคะ", 3], ["ลองพักน้ำเดือด|สักสามสิบวินาที", 5.5], ["แล้วค่อย|เทช้าๆ", 6.9]),
];

export const wholeLength = (one: Story) => one.sentences[one.sentences.length - 1].end;

/** Which sentence and which card are spoken at second `t`. */
export function spokenAt(one: Story, t: number): { sentence: number; card: number } {
  const found = one.sentences.findIndex((sentence) => t < sentence.end);
  const sentence = found < 0 ? one.sentences.length - 1 : found;
  const card = one.sentences[sentence].cards.findLastIndex((each) => t >= each.start);
  return { sentence, card: Math.max(0, card) };
}

// ── Counted facts ───────────────────────────────────────────────────────────

const MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
export function thaiPeriod({ from, to }: Pick<ProofNumber, "from" | "to">): string {
  const [first, last] = [from, to].map((day) => day.split("-").map(Number));
  const say = ([, month, day]: number[]) => `${day} ${MONTHS[month - 1]}`;
  const year = ([value]: number[]) => value + 543;
  return `${say(first)}${first[0] === last[0] ? "" : ` ${year(first)}`} ถึง ${say(last)} ${year(last)}`;
}

// ── Questions ───────────────────────────────────────────────────────────────

export interface Question { q: string; a: string; steps?: string[]; link?: { href: string; label: string } }

/** `managed`: the AI is ready without the customer's own keys. `minutes`: minutes of the trial, null while clips are counted. */
export function questions({ managed, minutes }: { managed: boolean; minutes: number | null }): { first: Question[]; more: Question[] } {
  return {
    first: [
      { q: "ทดลองฟรีต้องใช้บัตรไหม", a: `ไม่ต้อง ได้ใช้ครบแบบ Pro รวมการสั่งจากแชท AI${minutes === null ? "" : ` ทำคลิปได้รวม ${minutes} นาที`} ครบ 7 วันกลับเป็น Free เอง ไม่มีการตัดเงิน คลิปที่ทำไว้ยังอยู่จนถึงวันหมดอายุของคลิป` },
      { q: "ใช้เวลาทำนานแค่ไหน", a: "ปกติ 3 ถึง 6 นาที ถ้ามีพิธีกร AI ใช้ 15 ถึง 25 นาที" },
      {
        q: "ต้องตั้งค่า AI เองไหม",
        a: managed
          ? "ไม่ต้อง วางสคริปต์แล้วเริ่มได้เลย ส่วนพิธีกร AI และเสียงโคลน เชื่อมบัญชีเพิ่มภายหลังได้"
          : "มีคู่มือพาสมัครและเชื่อมบริการ AI ฟรีทีละขั้น ส่วนพิธีกร AI และเสียงโคลน เชื่อมบัญชีเพิ่มภายหลังได้",
      },
      { q: "ใช้เสียงตัวเองได้ไหม", a: "ได้ อัปคลิปที่พูดเอง หรือใช้เสียงโคลนผ่านบัญชี ElevenLabs ของคุณ" },
      { q: "แก้คลิปได้ไหม", a: "ได้ ทั้งซับ เพลง และภาพ แก้กี่รอบก็ไม่เสียนาทีเพิ่ม" },
      { q: "รายปีตัดเงินอัตโนมัติไหม", a: "จ่ายด้วย PromptPay คือจ่ายครั้งเดียว ถ้าจ่ายด้วยบัตรจะต่ออัตโนมัติ และยกเลิกได้จากหน้าตั้งค่า" },
      { q: "ยกเลิกรายเดือนได้ไหม", a: "ได้ทุกเมื่อจากหน้าตั้งค่า และใช้ต่อได้จนครบรอบ" },
      { q: "AI เห็นอะไรบ้าง", a: "เห็นเฉพาะงานคลิปในบัญชีของคุณ ไม่เห็นรหัสผ่านหรือข้อมูลจ่ายเงิน และลบตัวเชื่อมออกได้ทุกเมื่อ" },
    ],
    more: [
      {
        q: "เชื่อม Claude กับ HERO อย่างไร",
        a: "ทำครั้งเดียว ใช้เวลาประมาณ 2 นาที ไม่ต้องวางรหัสผ่านลงในแชท",
        steps: [
          "เปิดหน้า claude.ai/customize/connectors",
          "กด + Add แล้วเลือก Add custom connector",
          `วางลิงก์ ${MCP_URL}`,
          "กด Continue แล้วกด Add",
          "เข้าสู่ระบบด้วยบัญชี HERO แล้วพิมพ์สั่งทำคลิปได้เลย",
        ],
        link: { href: "/docs/mcp-agent", label: "ดูวิธีเชื่อมแบบละเอียด" },
      },
      { q: "ต้องเขียนโค้ดเป็นไหม", a: "ไม่ต้อง แค่วางลิงก์แล้วเข้าสู่ระบบ" },
      { q: "ใช้กับ AI ตัวไหนได้บ้าง", a: "ลูกค้าใช้จริงกับ Claude แล้ว ส่วน ChatGPT และ Grok กำลังทดสอบ สายเทคนิคใช้กับ Claude Code และ Codex ได้ ดูคำสั่งในคู่มือ" },
      { q: "สั่งจากแชทเสียเงินเพิ่มไหม", a: "ไม่เสีย ใช้โควตาเดียวกับแผนของคุณ ยกเว้นพิธีกร AI ที่ใช้บัญชี HeyGen ของคุณเอง แผน Free ทำบนเว็บได้ แต่สั่งจากแชทไม่ได้" },
      { q: "AI จะใช้โควตาเกินไหม", a: "ทุกงานมีเพดาน ถ้าต้องใช้เกินที่ประเมินไว้ ระบบหยุดรอให้คุณยืนยันบนเว็บก่อน จะให้ AI ประเมินก่อนเริ่มก็ได้" },
      { q: "เชื่อมไม่ติดทำอย่างไร", a: "ตรวจว่าใช้บัญชี HERO แผน Pro ขึ้นไป หรืออยู่ในช่วงทดลอง แล้วลบตัวเชื่อมและเพิ่มใหม่ ถ้ายังไม่ได้ แจ้งทีมงานจากปุ่มช่วยเหลือในแอป" },
      { q: "คลิปที่สั่งจากแชทอยู่ที่ไหน", a: "อยู่ในบัญชี HERO ของคุณ AI ส่งลิงก์ดาวน์โหลดให้ในแชท และเปิดแก้ต่อบนเว็บได้" },
      { q: "ซับไทยตรงเสียงแค่ไหน", a: "ซับตั้งเวลาตามเสียงพากย์จริง และแก้ข้อความได้ทุกจุดก่อนโหลด" },
      { q: "ทำเองบนเว็บได้อะไรอีก", a: "เลือกสไตล์ซับและเสียงพากย์ อัปคลิปของคุณเองแล้วให้ระบบตัดช่วงเงียบและใส่ซับให้ ใส่เพลงและโลโก้ วางภาพของคุณแทนช่วงไหนก็ได้ และให้ AI ช่วยเขียนสคริปต์เมื่อใช้แผน Pro ขึ้นไป" },
    ],
  };
}

// ── What the server hands to the page ───────────────────────────────────────

export interface HomePrice {
  name: string;
  /** Baht for a month, `฿250`. */
  month: string;
  /** What the plan holds, `80 นาที ใน 30 วัน`. */
  holds: string;
  /** Price without the yearly payment, `฿599`; null for the free plan. */
  byMonth: string | null;
}
export interface HomeData {
  prices: { free: HomePrice; pro: HomePrice; business: HomePrice };
  /** Null = no campaign, or no seat left: nothing on the page speaks of it. */
  founding: { remaining: number; total: number; percentOff: number } | null;
  proof: { byChat: { count: number; period: string }; made: { count: number; period: string } };
  managed: boolean;
  trialMinutes: number | null;
  templates: boolean;
}
