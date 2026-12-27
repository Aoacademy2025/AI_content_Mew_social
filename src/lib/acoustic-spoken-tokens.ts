import pronunciationEntries from "../../data/hero-voice/thai-pronunciations.json";
import {
  HERO_VOICE_SPEECH_NORMALIZER_VERSION,
  prepareHeroVoiceSpeechText,
} from "@/lib/hero-voice-speech";
import { withLookText } from "@/lib/look";
import { tokenizeWords } from "@/lib/tts-timing";

export const ACOUSTIC_SPOKEN_NORMALIZER_VERSION =
  `hero-155-spoken-v2:${HERO_VOICE_SPEECH_NORMALIZER_VERSION}:thai-boundaries-v2`;

export type AcousticSpokenSpan = {
  startChar: number;
  endChar: number;
  spokenThai: string;
};

/**
 * Exact non-special Thai CTC labels present in
 * `airesearch/wav2vec2-large-xlsr-53-th@3155938c549b23eee16b1d4b55dcb161b7fe4bcf`
 * (`vocab.json`), excluding `|`, `[UNK]`, `[PAD]`, and silent abbreviation/repeat `ฯ`/`ๆ`.
 */
export const THAI_CTC_VOCAB_CHARS = new Set<string>([
  ..."ฑๅกงฒะ๊้ฌซดใึญ่าฤ๋อฬทโภย็ลุเฝปีบฐตถศฟณหฮรพฆัควฏจแมฎฉ์ษำผขไูืนชิธฃส",
]);

const SILENT_THAI_GARAN_CLUSTER_RE = /[\u0E01-\u0E2E][\u0E31\u0E34-\u0E3A]?\u0E4C|\u0E4C/gu;

const THAI_ENGLISH_LETTER_NAMES: Record<string, string> = {
  A: "เอ", B: "บี", C: "ซี", D: "ดี", E: "อี", F: "เอฟ", G: "จี",
  H: "เอช", I: "ไอ", J: "เจ", K: "เค", L: "แอล", M: "เอ็ม", N: "เอ็น",
  O: "โอ", P: "พี", Q: "คิว", R: "อาร์", S: "เอส", T: "ที", U: "ยู",
  V: "วี", W: "ดับเบิลยู", X: "เอ็กซ์", Y: "วาย", Z: "แซด",
};

const THAI_DIGIT_WORDS = [
  "ศูนย์", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า",
] as const;

const THAI_UNIT_WORDS: Record<string, string> = {
  "กก": "กิโลกรัม",
  "กม": "กิโลเมตร",
  "ซม": "เซนติเมตร",
  "มม": "มิลลิเมตร",
  "มล": "มิลลิลิตร",
  kg: "กิโลกรัม",
  km: "กิโลเมตร",
  cm: "เซนติเมตร",
  mm: "มิลลิเมตร",
  ml: "มิลลิลิตร",
  tb: "เทราไบต์",
  gb: "กิกะไบต์",
  mb: "เมกะไบต์",
  kb: "กิโลไบต์",
  ghz: "กิกะเฮิรตซ์",
  mhz: "เมกะเฮิรตซ์",
  khz: "กิโลเฮิรตซ์",
  hz: "เฮิรตซ์",
};

/**
 * Fallback spoken readings for common creator-script English loanwords when not yet
 * listed in `data/hero-voice/thai-pronunciations.json` and not an all-caps acronym.
 */
const COMMON_ENGLISH_LOANWORD_READINGS: Record<string, string> = {
  pro: "โปร",
  max: "แม็กซ์",
  plus: "พลัส",
  mini: "มินิ",
  ultra: "อัลตร้า",
  live: "ไลฟ์",
  clip: "คลิป",
  clips: "คลิป",
  link: "ลิงก์",
  app: "แอป",
  apps: "แอป",
  online: "ออนไลน์",
  offline: "ออฟไลน์",
  free: "ฟรี",
  sale: "เซล",
  brand: "แบรนด์",
  creator: "ครีเอเตอร์",
  studio: "สตูดิโอ",
  line: "ไลน์",
  facebook: "เฟซบุ๊ก",
  instagram: "อินสตาแกรม",
  shopee: "ช้อปปี้",
  lazada: "ลาซาด้า",
  reels: "รีลส์",
  shorts: "ช็อตส์",
  podcast: "พอดแคสต์",
  // HERO-155: high-frequency Thai creator, marketing, AI, and social loanwords
  // observed dropping acoustic CTC coverage to `partial` on Gemini TTS scripts.
  content: "คอนเทนต์",
  video: "วิดีโอ",
  marketing: "มาร์เก็ตติ้ง",
  hook: "ฮุก",
  script: "สคริปต์",
  story: "สตอรี่",
  prompt: "พรอมพ์",
  engineering: "เอ็นจิเนียริ่ง",
  workflow: "เวิร์กโฟลว์",
  agent: "เอเจนต์",
  model: "โมเดล",
  claude: "คลอด",
  gemini: "เจมิไน",
  chatgpt: "แชตจีพีที",
  openai: "โอเพนเอไอ",
  youtube: "ยูทูบ",
  google: "กูเกิล",
  tiktok: "ติ๊กต็อก",
  vlog: "วล็อก",
  beta: "เบต้า",
  alpha: "อัลฟ่า",
  roll: "โรล",
  broll: "บีโรล",
  shop: "ช็อป",
  shopping: "ช้อปปิ้ง",
  coach: "โค้ช",
  review: "รีวิว",
  update: "อัปเดต",
  course: "คอร์ส",
  design: "ดีไซน์",
  style: "สไตล์",
  business: "บิสซิเนส",
  digital: "ดิจิทัล",
  social: "โซเชียล",
  media: "มีเดีย",
  click: "คลิก",
  share: "แชร์",
  follow: "ฟอลโลว์",
  comment: "คอมเมนต์",
  subscribe: "ซับสไครบ์",
  channel: "แชนแนล",
  upload: "อัปโหลด",
  download: "ดาวน์โหลด",
  export: "เอ็กซ์พอร์ต",
  import: "อิมพอร์ต",
  edit: "อีดิต",
  editor: "อีดิเตอร์",
  template: "เทมเพลต",
  tool: "ทูล",
  tools: "ทูลส์",
  data: "ดาต้า",
  plan: "แพลน",
  team: "ทีม",
  bonus: "โบนัส",
  promo: "โปรโม",
  promotion: "โปรโมชัน",
  viral: "ไวรัล",
  trend: "เทรนด์",
  algorithm: "อัลกอริทึม",
  product: "โปรดักต์",
  service: "เซอร์วิส",
  customer: "คัสโตเมอร์",
  client: "ไคลเอนต์",
  market: "มาร์เก็ต",
  budget: "บัดเจ็ต",
  smart: "สมาร์ท",
  auto: "ออโต้",
  automation: "ออโตเมชัน",
  magic: "เมจิก",
  tip: "ทิป",
  tips: "ทิปส์",
  hack: "แฮ็ก",
  hacks: "แฮ็กส์",
  step: "สเต็ป",
  guide: "ไกด์",
  check: "เช็ก",
  start: "สตาร์ต",
  stop: "สต็อป",
  page: "เพจ",
  post: "โพสต์",
  feed: "ฟีด",
  ads: "แอดส์",
  boost: "บูสต์",
  reach: "รีช",
  view: "วิว",
  views: "วิว",
  like: "ไลก์",
  inbox: "อินบ็อกซ์",
  chat: "แชต",
  bot: "บอต",
  chatbot: "แชตบอต",
  cloud: "คลาวด์",
  server: "เซิร์ฟเวอร์",
  system: "ซิสเต็ม",
  platform: "แพลตฟอร์ม",
  feature: "ฟีเจอร์",
  version: "เวอร์ชัน",
  premium: "พรีเมียม",
  starter: "สตาร์ตเตอร์",
  basic: "เบสิก",
  standard: "สแตนดาร์ด",
  package: "แพ็กเกจ",
  member: "เมมเบอร์",
  point: "พอยต์",
  voucher: "เวาเชอร์",
  coupon: "คูปอง",
  discount: "ดิสเคานต์",
  cashback: "แคชแบ็ก",
  delivery: "เดลิเวอรี",
  express: "เอ็กซ์เพรส",
  coffee: "คอฟฟี่",
  cafe: "คาเฟ่",
  hotel: "โฮเทล",
  resort: "รีสอร์ต",
  clinic: "คลินิก",
  spa: "สปา",
  salon: "ซาลอน",
  fitness: "ฟิตเนส",
  yoga: "โยคะ",
  diet: "ไดเอต",
  detox: "ดีท็อกซ์",
  vitamin: "วิตามิน",
  collagen: "คอลลาเจน",
  serum: "เซรั่ม",
  cream: "ครีม",
  lotion: "โลชัน",
  skincare: "สกินแคร์",
  makeup: "เมกอัป",
  fashion: "แฟชัน",
  luxury: "ลักชัวรี",
  minimal: "มินิมอล",
  modern: "โมเดิร์น",
  classic: "คลาสสิก",
  vintage: "วินเทจ",
  gaming: "เกมมิ่ง",
  gamer: "เกมเมอร์",
  stream: "สตรีม",
  streamer: "สตรีมเมอร์",
  influencer: "อินฟลูเอนเซอร์",
  affiliate: "แอฟฟิลิเอต",
  dropship: "ดรอปชิป",
  ecommerce: "อีคอมเมิร์ซ",
  marketplace: "มาร์เก็ตเพลส",
  freelance: "ฟรีแลนซ์",
  startup: "สตาร์ตอัป",
  investor: "อินเวสเตอร์",
  crypto: "คริปโต",
  bitcoin: "บิตคอยน์",
  condo: "คอนโด",
  solar: "โซลาร์",
  organic: "ออร์แกนิก",
  healthy: "เฮลตี้",
  clean: "คลีน",
  fresh: "เฟรช",
  super: "ซูเปอร์",
  mega: "เมกะ",
  mindset: "มายด์เซ็ต",
  skill: "สกิล",
  habit: "แฮบิต",
  focus: "โฟกัส",
  energy: "เอนเนอร์จี",
  balance: "บาลานซ์",
  passive: "แพสซีฟ",
  income: "อินคัม",
  remote: "รีโมต",
  hybrid: "ไฮบริด",
  meeting: "มีตติ้ง",
  project: "โปรเจกต์",
  report: "รีพอร์ต",
  slide: "สไลด์",
  notion: "โนชัน",
  canva: "แคนวา",
  capcut: "แคปคัต",
  figma: "ฟิกมา",
  zoom: "ซูม",
  slack: "สแล็ก",
  iphone: "ไอโฟน",
  ipad: "ไอแพด",
  macbook: "แม็กบุ๊ก",
  android: "แอนดรอยด์",
  apple: "แอปเปิล",
  samsung: "ซัมซุง",
  tesla: "เทสลา",
  netflix: "เน็ตฟลิกซ์",
  spotify: "สปอติฟาย",
  grab: "แกร็บ",
  promptpay: "พร้อมเพย์",
  dashboard: "แดชบอร์ด",
  analytics: "อนาไลติกส์",
  conversion: "คอนเวอร์ชัน",
  retention: "รีเทนชัน",
  engagement: "เอนเกจเมนต์",
  funnel: "ฟันเนล",
  traffic: "ทราฟฟิก",
  lead: "ลีด",
  audience: "ออดิเอนซ์",
  target: "ทาร์เก็ต",
  growth: "โกรท",
  scale: "สเกล",
  profit: "พรอฟิต",
  email: "อีเมล",
  website: "เว็บไซต์",
  web: "เว็บ",
  audio: "ออดิโอ",
  voice: "วอยซ์",
  avatar: "อวาตาร์",
  subtitle: "ซับไตเติล",
  caption: "แคปชัน",
  render: "เรนเดอร์",
};

type MultiWordPronunciation = {
  wordsLower: string[];
  perWordSpoken: string[];
};

const SINGLE_WORD_PRONUNCIATIONS = new Map<string, string>();
const MULTI_WORD_PRONUNCIATIONS: MultiWordPronunciation[] = [];

function splitGluedThaiReading(spoken: string, count: number): string[] {
  const trimmed = spoken.trim();
  if (count <= 1) return [trimmed];
  const spaced = trimmed.split(/\s+/u).filter(Boolean);
  if (spaced.length === count) return spaced;
  if (spaced.length > count) {
    const head = spaced.slice(0, count - 1);
    const tail = spaced.slice(count - 1).join("");
    return [...head, tail];
  }
  const compact = trimmed.replace(/\s+/gu, "");
  const segments = [...new Intl.Segmenter("th", { granularity: "word" }).segment(compact)]
    .map((part) => part.segment)
    .filter(Boolean);
  if (segments.length >= count) {
    const out: string[] = [];
    let index = 0;
    for (let slot = 0; slot < count; slot++) {
      const remainingSlots = count - slot;
      const take = slot === count - 1
        ? segments.length - index
        : Math.max(1, Math.round((segments.length - index) / remainingSlots));
      out.push(segments.slice(index, index + take).join(""));
      index += take;
    }
    if (out.every(Boolean)) return out;
  }
  return [compact, ...Array.from({ length: count - 1 }, () => "")];
}

for (const entry of pronunciationEntries) {
  const parts = entry.match.trim().split(/\s+/u).filter(Boolean);
  if (parts.length === 1) {
    SINGLE_WORD_PRONUNCIATIONS.set(
      parts[0].toLocaleLowerCase("en"),
      entry.spoken.replace(/\s+/gu, ""),
    );
  } else if (parts.length > 1) {
    MULTI_WORD_PRONUNCIATIONS.push({
      wordsLower: parts.map((part) => part.toLocaleLowerCase("en")),
      perWordSpoken: splitGluedThaiReading(entry.spoken, parts.length),
    });
  }
}
MULTI_WORD_PRONUNCIATIONS.sort((a, b) => b.wordsLower.length - a.wordsLower.length);

const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";
function toAsciiDigits(text: string): string {
  return text.replace(/[๐-๙]/gu, (ch) => String(THAI_DIGITS.indexOf(ch)));
}

function isNumericToken(word: string): boolean {
  const ascii = toAsciiDigits(word);
  return /^\d[\d,]*(?:\.\d+)?$/u.test(ascii);
}

const DIGIT_SEQUENCE_PREFIX_WORDS = new Set([
  "เบอร์", "โทร", "โทรศัพท์", "เบอร์โทร", "เบอร์โทรศัพท์",
  "otp", "pin", "รหัส", "รหัสผ่าน", "รหัสยืนยัน", "รหัสไปรษณีย์", "รหัสสินค้า",
  "เลขบัญชี", "เลขบัตร", "เลขบัตรประชาชน", "เลขบัตรเครดิต", "เลขประจำตัว",
]);

function readDigitsIndividually(rawDigits: string): string {
  return [...toAsciiDigits(rawDigits)]
    .filter((ch) => ch >= "0" && ch <= "9")
    .map((ch) => THAI_DIGIT_WORDS[Number(ch)])
    .join("");
}

/**
 * Strip silent Thai garan clusters (e.g. `ต์` in `คอมเมนต์`, `ธิ์` in `สิทธิ์`,
 * `ร์` in `เสิร์ฟ`, `ธุ์` in `พันธุ์`) that carry no acoustic realization in Thai speech.
 */
export function stripSilentThaiGaran(text: string): string {
  return text.normalize("NFC").replace(SILENT_THAI_GARAN_CLUSTER_RE, "");
}

/** Filter normalized spoken text down to exact `wav2vec2-large-xlsr-53-th` CTC characters. */
export function toThaiCtcCharacters(spoken: string): string {
  const canonical = stripSilentThaiGaran(spoken)
    .replace(/\u0E4D\u0E32/gu, "\u0E33")
    .replace(/\u0E40\u0E40/gu, "\u0E41")
    .replace(/\u0E05/gu, "\u0E04")
    .replace(/\u0E26/gu, "\u0E25");
  let out = "";
  for (const ch of canonical) {
    if (THAI_CTC_VOCAB_CHARS.has(ch)) out += ch;
  }
  return out;
}

function finalizeSpokenThai(candidate: string): string {
  const normalized = candidate.normalize("NFC");
  if (/[A-Za-z0-9๐-๙]/u.test(normalized)) return "";
  return toThaiCtcCharacters(normalized);
}

function expandAtomicLatinWord(word: string): string {
  const lower = word.toLocaleLowerCase("en");
  const dictHit = SINGLE_WORD_PRONUNCIATIONS.get(lower);
  if (dictHit) return finalizeSpokenThai(dictHit);

  if (/^[A-Z]$/u.test(word)) {
    return finalizeSpokenThai(THAI_ENGLISH_LETTER_NAMES[word] ?? "");
  }
  if (/^[A-Z]{2,6}$/u.test(word)) {
    return finalizeSpokenThai(
      [...word].map((ch) => THAI_ENGLISH_LETTER_NAMES[ch] ?? "").join(""),
    );
  }

  const versionMatch = /^v(\d+(?:\.\d+)?)$/iu.exec(toAsciiDigits(word));
  if (versionMatch) {
    return finalizeSpokenThai(`วี${prepareHeroVoiceSpeechText(versionMatch[1])}`);
  }

  const prepared = prepareHeroVoiceSpeechText(word);
  if (!/[A-Za-z0-9๐-๙]/u.test(prepared)) {
    return finalizeSpokenThai(prepared);
  }

  const digitThenUnitOrLetters = /^(\d[\d,]*(?:\.\d+)?)([A-Za-z]{1,4})$/u.exec(toAsciiDigits(word));
  if (digitThenUnitOrLetters) {
    const [, digits, suffix] = digitThenUnitOrLetters;
    const unitSpoken = THAI_UNIT_WORDS[suffix.toLocaleLowerCase("en")];
    if (unitSpoken) {
      return finalizeSpokenThai(`${prepareHeroVoiceSpeechText(digits)}${unitSpoken}`);
    }
    const spelledSuffix = [...suffix.toUpperCase()]
      .map((ch) => THAI_ENGLISH_LETTER_NAMES[ch] ?? "")
      .join("");
    if (spelledSuffix) {
      return finalizeSpokenThai(`${prepareHeroVoiceSpeechText(digits)}${spelledSuffix}`);
    }
  }

  const loanword = COMMON_ENGLISH_LOANWORD_READINGS[lower];
  if (loanword) return finalizeSpokenThai(loanword);

  if (lower.endsWith("s") && lower.length >= 4) {
    const singular = lower.slice(0, -1);
    const singularHit =
      SINGLE_WORD_PRONUNCIATIONS.get(singular) ?? COMMON_ENGLISH_LOANWORD_READINGS[singular];
    if (singularHit) return finalizeSpokenThai(singularHit);
  }

  return "";
}

function expandSingleLatinOrMixedWord(word: string): string {
  const direct = expandAtomicLatinWord(word);
  if (direct) return direct;

  // Mixed Thai/Latin/digit compound (e.g. `ขายOnline`, `ทำContent`, `3xเร็วขึ้น`, `GenZ`):
  // split on script boundaries and join only if every piece resolves cleanly.
  const runs = toAsciiDigits(word).match(/[\u0E00-\u0E7F]+|[A-Za-z]+|\d[\d,]*(?:\.\d+)?/gu);
  if (!runs || runs.length < 2) return "";
  const parts: string[] = [];
  for (const run of runs) {
    let spoken = "";
    if (/^[\u0E00-\u0E7F]+$/u.test(run)) {
      spoken = finalizeSpokenThai(run);
    } else if (/^\d/u.test(run)) {
      spoken = finalizeSpokenThai(prepareHeroVoiceSpeechText(run));
    } else {
      spoken = expandAtomicLatinWord(run);
    }
    if (!spoken) return "";
    parts.push(spoken);
  }
  return parts.join("");
}

/**
 * Deterministic spoken-Thai CTC projection over `tokenizeWords(displayText)`.
 *
 * Every returned `spokenThai` string contains ONLY characters in the pinned
 * `airesearch/wav2vec2-large-xlsr-53-th` CTC vocabulary, while `startChar` and
 * `endChar` always point to the exact UTF-16 word slice on the untouched
 * `displayText`. Display captions are never modified.
 */
export function buildSpokenSpansForAcousticAlignment(
  displayText: string,
): AcousticSpokenSpan[] {
  if (!displayText) return [];
  const words = tokenizeWords(displayText);
  if (!words.length) return [];

  const preassigned = new Map<number, string>();
  for (let i = 0; i < words.length; i++) {
    if (preassigned.has(i)) continue;
    for (const phrase of MULTI_WORD_PRONUNCIATIONS) {
      if (i + phrase.wordsLower.length > words.length) continue;
      let matches = true;
      for (let k = 0; k < phrase.wordsLower.length; k++) {
        if (words[i + k].word.toLocaleLowerCase("en") !== phrase.wordsLower[k]) {
          matches = false;
          break;
        }
        if (k > 0) {
          const between = displayText.slice(words[i + k - 1].endChar, words[i + k].startChar);
          if (!/^\s+$/u.test(between)) {
            matches = false;
            break;
          }
        }
      }
      if (matches && phrase.perWordSpoken.every((part) => finalizeSpokenThai(part).length > 0)) {
        for (let k = 0; k < phrase.wordsLower.length; k++) {
          preassigned.set(i + k, finalizeSpokenThai(phrase.perWordSpoken[k]));
        }
        i += phrase.wordsLower.length - 1;
        break;
      }
    }
  }

  const spans: AcousticSpokenSpan[] = [];
  let previousSpokenThai = "";

  for (let i = 0; i < words.length; i++) {
    const current = words[i];
    const prev = i > 0 ? words[i - 1] : undefined;
    const next = i + 1 < words.length ? words[i + 1] : undefined;
    const gapBefore = displayText.slice(prev ? prev.endChar : 0, current.startChar);
    const gapAfter = displayText.slice(current.endChar, next ? next.startChar : displayText.length);

    let spokenThai = preassigned.get(i) ?? "";

    if (!spokenThai) {
      const markerOnly = /^ๆ+$/u.exec(current.word);
      if (markerOnly) {
        if (previousSpokenThai) {
          spokenThai = previousSpokenThai.repeat(markerOnly[0].length);
        }
      } else {
        const attachedMarkers = /^(.+?)(ๆ+)$/u.exec(current.word);
        if (attachedMarkers) {
          const [, baseWord, markers] = attachedMarkers;
          const baseSpoken = isNumericToken(baseWord)
            ? finalizeSpokenThai(prepareHeroVoiceSpeechText(baseWord))
            : /[A-Za-z]/u.test(baseWord)
              ? expandSingleLatinOrMixedWord(baseWord)
              : finalizeSpokenThai(baseWord);
          if (baseSpoken) {
            spokenThai = baseSpoken.repeat(markers.length + 1);
            previousSpokenThai = baseSpoken;
          }
        } else if (isNumericToken(current.word)) {
          const asciiDigits = toAsciiDigits(current.word);
          const prevLower = prev?.word.toLocaleLowerCase("en") ?? "";
          const isDigitSequence = (prev !== undefined
            && DIGIT_SEQUENCE_PREFIX_WORDS.has(prevLower)
            && /^\s*$/u.test(gapBefore))
            || (/^0\d{8,}$/u.test(asciiDigits));

          // Time HH:MM น. pattern: e.g. `09` `:` `30` `น.`
          const afterNextGap = next
            ? displayText.slice(next.endChar, i + 2 < words.length ? words[i + 2].startChar : displayText.length)
            : "";
          const isHourBeforeMinute = next !== undefined
            && /^[:.]$/u.test(gapAfter)
            && isNumericToken(next.word)
            && toAsciiDigits(next.word).length === 2
            && ((i + 2 < words.length && words[i + 2].word === "น" && /^\s*$/u.test(afterNextGap))
              || (prev?.word === "เวลา" && /^\s*$/u.test(gapBefore)));

          if (isHourBeforeMinute && next) {
            const hour = Number(asciiDigits);
            const minute = Number(toAsciiDigits(next.word));
            if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
              const hasTrailingNor = i + 2 < words.length && words[i + 2].word === "น";
              if (minute > 0) {
                spokenThai = finalizeSpokenThai(`${prepareHeroVoiceSpeechText(String(hour))}นาฬิกา`);
                preassigned.set(
                  i + 1,
                  finalizeSpokenThai(
                    hasTrailingNor
                      ? prepareHeroVoiceSpeechText(String(minute))
                      : `${prepareHeroVoiceSpeechText(String(minute))}นาที`,
                  ),
                );
                if (hasTrailingNor) {
                  preassigned.set(i + 2, finalizeSpokenThai("นาที"));
                }
              } else {
                spokenThai = finalizeSpokenThai(prepareHeroVoiceSpeechText(String(hour)));
                if (hasTrailingNor) {
                  preassigned.set(i + 1, finalizeSpokenThai("นา"));
                  preassigned.set(i + 2, finalizeSpokenThai("ฬิกา"));
                } else {
                  preassigned.set(i + 1, finalizeSpokenThai("นาฬิกา"));
                }
              }
            }
          }

          if (!spokenThai) {
            if (isDigitSequence) {
              spokenThai = finalizeSpokenThai(readDigitsIndividually(asciiDigits));
            } else {
              const isRangeSecondNumber = prev !== undefined
                && isNumericToken(prev.word)
                && /^(?:\s*[–—]\s*|\s*-\s*)$/u.test(gapBefore);
              const currencyMatch = /([+-]?)\s*([฿$€£])\s*$/u.exec(gapBefore);
              const signedMatch = !isRangeSecondNumber && !currencyMatch
                ? /(?:^|[\s([{"'])([+-])$/u.exec(gapBefore)
                : null;

              let expr = asciiDigits;
              if (currencyMatch) {
                const [, sign, symbol] = currencyMatch;
                if (symbol === "฿" && next?.word === "บาท" && /^\s*$/u.test(gapAfter)) {
                  expr = `${sign}${asciiDigits}`;
                } else {
                  expr = `${sign}${symbol}${asciiDigits}`;
                }
              } else if (signedMatch) {
                expr = `${signedMatch[1]}${asciiDigits}`;
              }

              if (/^\s*%/u.test(gapAfter)) {
                expr = `${expr}%`;
              } else if (/^\s*\+(?![\d+.]|\s*\d)/u.test(gapAfter)
                && (!next || !isNumericToken(next.word))) {
                expr = `${expr}+`;
              }

              const expanded = finalizeSpokenThai(prepareHeroVoiceSpeechText(expr));
              spokenThai = isRangeSecondNumber && expanded ? `ถึง${expanded}` : expanded;
            }
          }
        } else if ((current.word === "C" || current.word === "F")
          && prev !== undefined
          && isNumericToken(prev.word)
          && /^\s*°\s*$/u.test(gapBefore)) {
          spokenThai = finalizeSpokenThai(current.word === "C" ? "องศาเซลเซียส" : "องศาฟาเรนไฮต์");
        } else if ((current.word === "x" || current.word === "X")
          && prev !== undefined
          && next !== undefined
          && isNumericToken(prev.word)
          && isNumericToken(next.word)
          && /^\s*$/u.test(gapBefore)
          && /^\s*$/u.test(gapAfter)) {
          spokenThai = finalizeSpokenThai("คูณ");
        } else if (prev !== undefined
          && isNumericToken(prev.word)
          && /^\s*$/u.test(gapBefore)
          && THAI_UNIT_WORDS[current.word.toLocaleLowerCase("en")]) {
          spokenThai = finalizeSpokenThai(THAI_UNIT_WORDS[current.word.toLocaleLowerCase("en")]);
        } else if (/^\./u.test(gapAfter) && THAI_UNIT_WORDS[current.word]) {
          spokenThai = finalizeSpokenThai(THAI_UNIT_WORDS[current.word]);
        } else if (/[A-Za-z0-9๐-๙]/u.test(current.word)) {
          spokenThai = expandSingleLatinOrMixedWord(current.word);
        } else {
          spokenThai = finalizeSpokenThai(current.word);
        }

        if (spokenThai) {
          previousSpokenThai = spokenThai;
        }
      }
    } else {
      previousSpokenThai = spokenThai;
    }

    if (spokenThai) {
      spans.push({
        startChar: current.startChar,
        endChar: current.endChar,
        spokenThai,
      });
    }
  }

  return spans;
}

/** The words as the caption design divides them, so that the clock and the cards agree. */
export function spokenSpansForDesign(text: string, design?: { look?: unknown }): AcousticSpokenSpan[] {
  const spans = () => buildSpokenSpansForAcousticAlignment(text);
  return design ? withLookText(design.look, spans) : spans();
}
