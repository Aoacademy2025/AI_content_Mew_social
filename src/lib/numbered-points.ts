import { baseGraphemeCount, maxCardCharsFor } from "./card-line-budget";
import { tokenizeWords } from "./tts-timing";

const THAI_NUMBERS = ["สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด"];
const ANY_NUMBER = "[0-9๐-๙]|ศูนย์|หนึ่ง|เอ็ด|สอง|สาม|สี่|ห้า(?!ม|ง)|หก|เจ็ด|แปด|เก้า|สิบ|ร้อย|พัน";

// "ช่างดูสามจุด", "ลดค่าไฟ 3 วิธี". Not a part of a longer number, not a look back at a list
// that is already over (ทั้งสามข้อ), and not a word that only starts like a counting word.
const ANNOUNCES = new RegExp(
  "(?<![0-9๐-๙.,:/-]|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน|ยี่|เท่า)(?<!(?:ทั้ง|ครบ|ที่|ข้อ|เรื่อง|วิธี|ขั้นตอน)\\s*)"
  + `([2-7๒-๗]|${THAI_NUMBERS.join("|")})\\s*`
  + `(?:จุด(?!\\s*(?:${ANY_NUMBER}))|ข้อผิดพลาด|ข้อ(?!มูล|ความ|ต่อ|เท้า|มือ|ศอก|เข่า|นิ้ว|พับ|สอบ)|เหตุผล|สาเหตุ|เคล็ดลับ|เทคนิค|สัญญาณ|อย่าง|เรื่อง|วิธี|ขั้นตอน|สิ่ง)`
  + "(?!\\s*(?:แรก|สุดท้าย|ก่อนหน้า|ที่แล้ว|ที่ผ่านมา|ข้างต้น))",
  "gu",
);
const HAS_OWN_NUMBER = new RegExp(
  `^\\s*(?:${ANY_NUMBER}|สุดท้าย|(?:ข้อ|จุด|อย่าง|เรื่อง|วิธี|ขั้นตอน|ขั้น|สิ่ง)\\s*(?:ที่|แรก|สุดท้าย|${ANY_NUMBER})|(?:first|second|third|fourth|fifth|one|two|three|four|five|six|seven|next|then|finally|last|lastly|step|tip|number|no\\.)(?![a-z]))`, "iu",
);
// "3 ways to save", "Here are five easy tips". Only as a heading: "He gave me 3 reasons" tells a story.
const ENGLISH_NUMBERS = ["two", "three", "four", "five", "six", "seven"];
const ENGLISH_ANNOUNCES = new RegExp(
  "^(?:(?:here(?:'s|’s| are| is)|try|use|follow|remember|avoid|check|do|learn|you need|the|these|top|just|only)\\s+)*"
  + `([2-7]|${ENGLISH_NUMBERS.join("|")})\\s+(?:(?:simple|easy|quick|smart|small|common|big|good|great|best|key|important|free|cheap|daily|more)\\s+)*`
  + "(?:ways?|steps?|tips?|tricks?|hacks?|rules?|habits?|mistakes?|reasons?|signs?|things)"
  + "(?=\\s*$|\\s+(?:to|for|that|you|your|you're|you’re|why|when|before|after|every|in|on|with|if|not|most|beginners?|people|everyone)(?![a-z]))", "iu",
);
const ENGLISH_STORY = /(?<![a-z])(?:he|she|they|him|his|her|them|their|we|us|our|i|i'm|i’m|me|my|was|were|had|did|found|saw|heard|took|gave|left|died|dead|killed?|killer|ghosts?|murder|police|happened|became|once|yesterday|ago|that night|last night)(?![a-z])/iu;
const ASKS = /(?:ไหม|มั้ย|หรือยัง|รึยัง|หรือเปล่า|รึเปล่า)(?:ครับ|คะ|ค่ะ|นะ)?$/u;
// Words that open or close any sentence say nothing about a list.
const COMMON_EDGE = new Set((
  "แล้ว และ แต่ ก็ ที่ ซึ่ง หรือ เพราะ ว่า คือ จะ ของ ใน ให้ มี เป็น นี้ นั้น นี่ ครับ ค่ะ คะ จ้า จ้ะ นะ เลย ด้วย กัน อยู่ ได้ มาก ไป มา ๆ "
  + "a an the and or but so to of in on at for with by from is are be it its it's this that you your not"
).split(" "));

const plain = (text: string) => text.replace(/[\u2060\u200B\uFEFF]/gu, "").replace(/\s+/gu, " ").replace(/[\s.!?…,]+$/u, "").trim();

function sharedForms(text: string): Set<string> {
  const words = tokenizeWords(text).map(({ word }) => word.toLowerCase());
  const forms = new Set<string>();
  if (ASKS.test(text)) forms.add("asks");
  const first = words[0], last = words[words.length - 1];
  if (words.length > 1 && first && !COMMON_EDGE.has(first)) forms.add(`first:${first}`);
  if (words.length > 1 && last && !COMMON_EDGE.has(last)) forms.add(`last:${last}`);
  return forms;
}

// What may still follow the count: "สามจุดนี้ก่อน", "3 สิ่งที่ห้ามทำ". Anything else may already be the first point.
const REST_OF_ANNOUNCEMENT = /^(?:นี้|ที่|ต่อไปนี้|ก่อน|ง่าย|หลัก|สำคัญ|ด้วยกัน|เลย|เท่านั้น|พอ|ครับ|ค่ะ|คะ|นะ|$)/u;

// "3 วิธีใช้ AI ให้เร็ว": straight after one of these comes what the list is about.
const NAMES_ITS_TOPIC = /(?:วิธี|ขั้นตอน|เคล็ดลับ|เทคนิค|เหตุผล|สาเหตุ|สัญญาณ|ข้อผิดพลาด)$/u;

function announcedCount(text: string): number {
  const english = ENGLISH_ANNOUNCES.exec(text)?.[1]?.toLowerCase();
  if (english) return ENGLISH_NUMBERS.includes(english) ? ENGLISH_NUMBERS.indexOf(english) + 2 : Number(english);
  const found = [...text.matchAll(ANNOUNCES)];
  if (found.length !== 1) return 0;
  const rest = text.slice(found[0]!.index + found[0]![0].length);
  if (!REST_OF_ANNOUNCEMENT.test(rest.trim()) && !(NAMES_ITS_TOPIC.test(found[0]![0]) && /^\p{L}/u.test(rest))) return 0;
  const raw = found[0]![1]!;
  const spoken = THAI_NUMBERS.indexOf(raw);
  if (spoken >= 0) return spoken + 2;
  const digit = "๐๑๒๓๔๕๖๗".indexOf(raw);
  return digit > 0 ? digit : Number(raw);
}

// ── Does the list teach or advise? A story that only mentions a count gets no numbers. ──
const LIST_NAME = /วิธี|ขั้นตอน|เคล็ดลับ|เทคนิค|ทริค|บทเรียน|ข้อ(?:ผิดพลาด|ห้าม|ควร)/u;
// These also belong to stories ("ก่อนตึกถล่มมีสัญญาณ 3 อย่าง"), so only as a heading: "3 สาเหตุ", "สัญญาณเตือน 3 อย่าง".
const CAUSE_NAME = /(?:เหตุผล|สาเหตุ|สัญญาณ)$/u;
const CAUSE_HEADING = /^(?:เหตุผล|สาเหตุ|สัญญาณ)/u;
const RULE = /ควร|ห้าม|อย่า(?!ง)|ที่(?:เรา|คุณ)?ต้อง(?!การ|สงสัย)/u;
const CHECK = "เช็[กค]|ตรวจ|สังเกต|สำรวจ|ดู(?!แล|ด)";
const ADVISE = "เตรียม|พก|ระวัง|(?:หลีก)?เลี่ยง|งด|จำ(?!เป็น|นวน|กัด|นำ|ได้)|ต้อง(?:รู้|มี|ทำ|ระวัง|เลี่ยง|เตรียม|พก|จำ)";
const DIRECTIVES = ["อย่า", "ห้าม", "ควร", "ต้อง", "เช็ก", "เช็ค", "ตรวจ", "ดู", "เตรียม", "พก", "ระวัง", "เลี่ยง", "งด", "ลอง"];
// Said to the viewer ("เช็กสามจุด", "ก่อนซื้อให้เช็ก…") or by an expert who shows how; any other subject may be a story.
const toViewer = (verbs: string) => new RegExp(
  `^(?:แค่|ให้|ก็|คุณ|ต้อง|ควร|ลอง|อย่าลืม|ช่าง|หมอ|เชฟ|โค้ช)*(?:${verbs})|^(?:ก่อน|ถ้า|หาก|เวลา|ไป(?!ถึง|เจอ|เห็น|หา|${verbs})|อยาก(?!${verbs})).+(?:${verbs})`, "u",
);
const CHECKS_FOR_VIEWER = toViewer(CHECK);
const ADVISES_VIEWER = toViewer(ADVISE);
const ENDS_ON_CHECK = new RegExp(`(?:${CHECK})$`, "u");
const ACTS_FOR_VIEWER = /^(?:ก่อน|ถ้า|หาก|เวลา|อยาก).+ทำ$/u;
const ASKS_OPEN = /(?:ไหน|อะไร|เท่าไร|เท่าไหร่|ยังไง|อย่างไร|ใคร|ทำไม|เมื่อไร|เมื่อไหร่)$|\?\s*$/u;
const STORY_TIME = /เมื่อ(?:วาน|คืน|เช้า|กี้)|(?:วัน|คืน|ตอน|ปี|เช้า)นั้น|(?:วัน|คืน|ครั้ง)หนึ่ง|จู่\s*ๆ|ทันใด|ในที่สุด/u;
const TALE = /ผี(?!เสื้อ)|วิญญาณ|ศพ|คำสาป|หลอน|ก่อนตาย|ฆ่า|ฆาตกร|เหยื่อ|เจ้าชาย|เจ้าหญิง|พระราชา|ราชินี|กษัตริย์|แม่มด|มังกร/u;
const SPEECH = /ถาม|บอก|พูด|ตอบ|เล่า|สั่ง|ฝาก|ขอร้อง|ตะโกน|กระซิบ|โทรมา|ทักมา/u;
const NOT_A_PERSON = /แม่(?:บ้าน|ครัว|เหล็ก|กุญแจ)|เส้นผม|(?:สระ|ดูแล|บำรุง|ย้อม)ผม|ผม(?:ร่วง|แห้ง|เสีย|หงอก|บาง|มัน)/gu;
const PEOPLE = new Set((
  "เขา เธอ ผม ฉัน ดิฉัน หนู กู พวกเขา แม่ พ่อ คุณแม่ คุณพ่อ ยาย ปู่ ย่า ลุง ป้า น้า อา พี่ น้อง เพื่อน สามี ภรรยา เมีย ผัว ครู คุณครู "
  + "หัวหน้า เจ้านาย พนักงาน ตำรวจ นักสืบ สายลับ โจร คนร้าย ยาม ทหาร พยาน เจ้าหน้าที่ พระเอก นางเอก"
).split(" "));
// Advice is often about them ("ลูกไม่กินผัก ทำ 3 ข้อนี้"); they tell a story only as the one who acts.
const CLOSE_ONES = new Set("ลูก ลูกชาย ลูกสาว เด็ก ลูกค้า แฟน หมา แมว ทีม คนไข้".split(" "));

const namesAny = (text: string, people: ReadonlySet<string>) =>
  tokenizeWords(text.replace(NOT_A_PERSON, " ")).some(({ word }) => people.has(word));

/** `said` is the whole announcement, `around` the captions next to the list, `asks` a list of questions. */
function listTeaches(said: string, items: readonly string[], shared: readonly string[], around: readonly string[], asks: boolean): boolean {
  if ([said, ...items].some((text) => TALE.test(text))) return false;
  if (ENGLISH_ANNOUNCES.test(said)) return !asks && ![said, ...items, ...around].some((text) => ENGLISH_STORY.test(text));
  const found = [...said.matchAll(ANNOUNCES)].pop();
  if (!found) return false;
  const lead = said.slice(0, found.index).trim();
  const phrase = lead.slice(lead.lastIndexOf(" ") + 1);
  const showsList = /^\s*(?:ต่อไป)?นี้/u.test(said.slice(found.index + found[0].length));

  if ([said, ...items].some((text) => STORY_TIME.test(text) || namesAny(text, PEOPLE)) || namesAny(phrase, CLOSE_ONES)) return false;
  if (around.some((text) => STORY_TIME.test(text) || /เขา(?!ใหญ่|ค้อ)|เธอ/u.test(text) || (SPEECH.test(text) && namesAny(text, PEOPLE)))) return false;
  if (/(?:แล้ว|มา|เคย\S*|เหลือ\S*|มีเหตุผล)$/u.test(phrase) || (/ลอง/u.test(phrase) && !showsList)) return false;
  if (["พบ", "เจอ", "เห็น", "โดน", "ถูก"].some((word) => shared.includes(`first:${word}`))) return false;

  // "ดูสามเรื่อง" is as often three films as three things to look at.
  const checks = showsList ? CHECKS_FOR_VIEWER.test(phrase) || ENDS_ON_CHECK.test(phrase)
    : CHECKS_FOR_VIEWER.test(phrase) && !(phrase.endsWith("ดู") && found[0].endsWith("เรื่อง"));
  const causes = CAUSE_NAME.test(found[0]) || CAUSE_HEADING.test(phrase);
  if (asks) {
    return checks || /ถามตัวเอง|(?:ต้อง|ควร)ถาม/u.test(phrase) || (causes && /สัญญาณ/u.test(said));
  }
  const directs = DIRECTIVES.some((word) => shared.includes(`first:${word}`));
  return LIST_NAME.test(said) || causes || RULE.test(said) || ADVISES_VIEWER.test(phrase) || ACTS_FOR_VIEWER.test(phrase)
    || (checks && (showsList || directs)) || (showsList && (directs || /(?:ทำ|ลอง|ใช้)$/u.test(phrase)));
}

/**
 * The points of a list the script itself announces: caption index → 1, 2, 3 …
 * "ช่างดูสามจุด | แผ่นกรองหนาไหม | คอยล์สกปรกไหม | น้ำทิ้งไหลดีไหม". Only when exactly that many
 * captions of one form follow straight after it and the list teaches or advises; in any doubt
 * there are no numbers at all.
 */
export function numberedPoints(captions: readonly { text: string }[], subtitleSize: number): Map<number, number> {
  const points = new Map<number, number>();
  const texts = captions.map(({ text }) => plain(typeof text === "string" ? text : ""));
  // Room for the number itself, so a caption never needs a second line because of it.
  const room = maxCardCharsFor(subtitleSize) - 3;
  for (let at = 0; at < texts.length; at++) {
    const count = announcedCount(texts[at]!);
    // "3 สิ่ง | ที่ห้ามทำ" is one announcement on two captions.
    const first = at + (/^(?:ที่|นี้|ต่อไปนี้)/u.test(texts[at + 1] ?? "") ? 2 : 1);
    const items = count ? texts.slice(first, first + count) : [];
    if (!count || items.length !== count) continue;
    if (items.some((text) => !text || baseGraphemeCount(text) > room || HAS_OWN_NUMBER.test(text) || announcedCount(text) > 0)) continue;
    const forms = items.map(sharedForms);
    const after = sharedForms(texts[first + count] ?? "");
    const shared = [...forms[0]!].filter((form) => forms.every((set) => set.has(form)));
    if (!shared.length || shared.some((form) => after.has(form))) continue;
    if (new Set(items).size !== count) continue;
    // "ให้เช็กเลย | 4 จุดนี้": a caption that is only the count belongs to the one before it.
    const opens = at > 0 && texts[at]!.search(ANNOUNCES) === 0 && !ENGLISH_ANNOUNCES.test(texts[at]!) ? at - 1 : at;
    const around = [...texts.slice(Math.max(0, opens - 2), opens), texts[first + count] ?? ""];
    const asks = items.some((text, index) => ASKS.test(text) || ASKS_OPEN.test(text) || ASKS_OPEN.test(captions[first + index]!.text));
    if (!listTeaches(texts.slice(opens, first).join(" "), items, shared, around, asks)) continue;
    items.forEach((_, index) => points.set(first + index, index + 1));
    at = first + count - 1;
  }
  return points;
}

/** Styles where one word at a time is the show keep their captions free of numbers. */
export function takesPointNumbers(style: { preset: string; effect: string; cardLen?: string }): boolean {
  return style.preset !== "karaoke-box" && !["karaoke", "highlight", "typewriter"].includes(style.effect) && style.cardLen !== "1";
}

/** Numbers somebody switched off in a clip stay off when another style, or the same one again, is put on it. */
export function numbersStayOff<Style extends { numberPoints?: boolean }>(style: Style, clip: { numberPoints?: unknown } | null | undefined): Style {
  return clip?.numberPoints === false ? { ...style, numberPoints: false } : style;
}

/** A caption look put on a clip by itself does not decide about list numbers: the clip keeps what it had. */
export function keepNumbers<Style extends { numberPoints?: boolean }>(style: Style, clip: { numberPoints?: unknown } | null | undefined): Style {
  return clip?.numberPoints === true && style.numberPoints === undefined ? { ...style, numberPoints: true } : numbersStayOff(style, clip);
}

/** The number each caption shows in this style; empty for every style that did not ask for it. */
export function captionPointNumbers(
  captions: readonly { text: string }[],
  style: { numberPoints?: boolean; preset: string; effect: string; fontSize: number },
): Map<number, number> {
  return style.numberPoints && takesPointNumbers(style) ? numberedPoints(captions, style.fontSize) : new Map();
}
