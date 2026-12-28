/** Who says a line of a chat card. "note": the narrator, whose words stand between the messages and in none of them. */
export type ChatVoice = "note" | "left" | "right";

const LEAD = /^([ก-๎A-Za-z0-9\s]{0,40}?)(?<!คำ)(?:ถาม|ตอบ|บอก|ทัก|พิมพ?์?|เขียน|คอมเมน[ตท]์?|รีวิว)(?:มา|ต่อ|กลับ|เพิ่ม|อีก|ไป)*(?:หมอ|ผม|เรา|ฉัน|หนู|แม่|พ่อ|พี่|ครู|ร้าน|ลูกค้า)?ว่า\s*[:：]?\s*(?=\S)/u;
/** "อยากบอกว่า", "ไม่ได้ถามว่า": the narrator is still the one who speaks. */
const NO_MESSAGE = /(?:ขอ|อยาก(?:จะ)?|ต้อง|จะ|ไม่(?:ได้|เคย)?|ชอบ|มัก(?:จะ)?|ถ้า\S*|หาก\S*|เวลา\S*)$/u;
const OWN_SIDE = /^(?:(?:แล้ว|ก็|พอ|เลย)\s*)*(?:ผม(?!ร่วง|หงอก|สวย|เสีย|แห้ง)|ฉัน|ดิฉัน|เรา|หนู|ร้าน(?:ค้า|เรา)?|แม่ค้า|พ่อค้า|แอดมิน|ทีมงาน|ครู|โค้ช)/u;
/** The narrator is back, with what the message did to them. */
const READS = /^(?:พอ)?(?:ได้)?(?:อ่าน|ฟัง|เห็น|ได้ยิน)(?:แล้ว|จบ|ข้อความ)/u;
/** Said to somebody: thanks, a question, a request. */
const TO_SOMEBODY = /^(?:ขอบคุณ|ขอบใจ|ขอบพระคุณ)|(?:นะ|ไหม|มั้ย|ล่ะ|ไหน(?:ลูก)?|เท่าไ(?:ร|หร่)|เมื่อไ(?:ร|หร่)|ยังไง|หรือยัง|หรือเปล่า|[?？])$/u;
const POLITE = /(?:คะ|ค่ะ|ครับ|จ้า|จ้ะ)$/u;

/** What the narrator puts in front of a message: "น้องมิ้นทักมาว่า" in "น้องมิ้นทักมาว่า พี่คะ". */
export function saidLead(text: string): string {
  const lead = text.match(LEAD);
  return lead && !NO_MESSAGE.test(lead[1].trim()) ? lead[0].trim() : "";
}

/**
 * Who says each phrase of a script in which somebody is quoted, or null when nobody is. A message
 * goes on only as far as its words show that it does: what may be the narrator's is no bubble.
 * `ends`: phrases that never belong to a message.
 */
export function chatVoices(phrases: readonly string[], ends: (phrase: string) => boolean): ChatVoice[] | null {
  // "ถามว่าแพงไหม" without anybody who asks is a manner of speaking.
  const leads = phrases.map((phrase, i) => {
    const lead = saidLead(phrase);
    return i || !/^ถาม/u.test(lead) ? lead : "";
  });
  const first = leads.findIndex(Boolean);
  if (first < 0) return null;
  const voices: ChatVoice[] = phrases.map(() => "note");
  const told = phrases.slice(0, first);
  const politeTeller = told.some((phrase) => POLITE.test(phrase));
  let side: ChatVoice = "left", who = "", own: RegExp | null = null, tellerSpoke = false;
  for (let i = first; i < phrases.length; i++) {
    if (!leads[i]) {
      // "วันนี้หนูได้ 71 คะแนน", after the narrator: the one who was quoted speaks again.
      if (own?.test(phrases[i])) voices[i] = side;
      continue;
    }
    const name = phrases[i].match(LEAD)![1].trim();
    if (OWN_SIDE.test(name)) {
      side = "right";
      tellerSpoke = true;
    }
    // The right is the narrator's. Everybody else they name is on the other side.
    else if (name && tellerSpoke) side = "left";
    else if (who && (name && name !== who || !name && /^ตอบ/u.test(leads[i]))) side = side === "left" ? "right" : "left";
    else if (!who) side = "left";
    who = name || who || "?";
    const said = phrases[i].slice(leads[i].length).trim();
    const pronoun = said.match(/หนู|ดิฉัน|(?<!เ)ผม/u)?.[0] ?? (/ครับ/u.test(said) ? "(?<!เ)ผม" : /คะ|ค่ะ/u.test(said) ? "หนู|ดิฉัน" : "");
    own = pronoun && !told.some((phrase) => new RegExp(pronoun, "u").test(phrase)) ? new RegExp(pronoun, "u") : null;
    voices[i] = side;
    let last = i;
    // Quotation marks say themselves where the message ends.
    if (/^["“]/u.test(said)) {
      const closes = phrases.findIndex((phrase, j) => j >= i && /["”]/u.test(j === i ? said.slice(1) : phrase));
      if (closes >= 0) {
        voices.fill(side, i, closes + 1);
        i = closes;
        continue;
      }
    }
    for (let j = i + 1; j < phrases.length && !leads[j]; j++) {
      const mine = own?.test(phrases[j]);
      if (!mine && (READS.test(phrases[j]) || OWN_SIDE.test(phrases[j]) || ends(phrases[j]) && !/^จะ/u.test(phrases[j]))) break;
      if (mine || TO_SOMEBODY.test(phrases[j]) || !politeTeller && POLITE.test(phrases[j])) last = j;
    }
    voices.fill(side, i, last + 1);
    i = last;
  }
  return voices;
}
