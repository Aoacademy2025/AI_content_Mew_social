import { isCurrentLook, lookField, type Look } from "./look";
import { narrativeMotionDirection } from "./motion-narrative";
import { facesDuringOverlay, overlayFaceZones, type OverlayShot } from "./overlay-face-zones";

/**
 * EP5/S2 Backlog #6 — Animated Infographics / Stat Cards (`statCards: boolean`).
 *
 * Pure, deterministic detector and planner for animated numeric callout badges:
 * - Scans caption cards for salient statistics, percentages, multipliers, currency amounts,
 *   or quantified claims (e.g. `"300%"`, `"10x"`, `"฿990"`, `"3 เท่า"`, `"7 วัน"`, `"1,500 คน"`).
 * - Extracts `{ valueText, labelText }` so the Remotion & preview `StatCardOverlay` can render
 *   a centered stat callout card without colliding with the opening `headlineHook`
 *   or crowding back-to-back scenes.
 */

export type StatCardItem = {
  id: string;
  valueText: string;
  labelText: string;
  /** The start of `labelText` that is said before the amount and stands above it.
   * Without it the whole label stands below. */
  aboveText?: string;
  startMs: number;
  endMs: number;
  /** The amount is said while the card before it is still leaving, so this one comes in this much after `startMs`. */
  waitMs?: number;
  accentColor?: string;
  /** Omitted for a card in the usual place of its look. */
  topPercent?: number;
  look?: Look;
};

export type StatCaptionInput = {
  text: string;
  startMs: number;
  endMs: number;
  tag?: string;
};

export type ShownMotionCard = {
  startMs: number; endMs: number; texts?: readonly { text: string }[];
  /** What an older card says: only a number card leaves its amount to it. */
  said?: readonly string[];
  /** When its picture has faded out, if that is after `endMs`. */
  goneMs?: number;
  /** How far down its drawing reaches (percent from the top); 100 leaves no room for a number card. */
  drawnTo?: number;
};

export type PlanStatCardsOptions = {
  enabled?: boolean;
  /** Omitted: the cards of a design saved before the large panel, with their own rules and place. */
  look?: Look;
  /** End timestamp (ms) of an active opening `headlineHook` so stat cards never overlap it. */
  headlineHookEndMs?: number;
  totalDurationMs?: number;
  shots?: readonly OverlayShot[];
  /** Motion cards of the base video with the texts they show. A shot that carries its own
   * motion card says it by itself. */
  motionCards?: readonly ShownMotionCard[] | null;
  /** When a presenter is on screen. */
  presenterTurns?: readonly { startMs: number; endMs: number }[];
  /** Explicit spacing wins over the normal 3s gap and short comparison timing. */
  minGapMs?: number;
  /** Maximum stat cards across a short video (default 4). */
  maxCards?: number;
  /** Optional accent color for the stat number badge. */
  accentColor?: string;
};

const RATING_FRACTION_RE = /^(?:100|[1-9]\d?(?:\.\d)?)\/(?:100|10|5)$/u;

const STAT_CANDIDATE_RE =
  /(?:(?<!\d[/.])(?:100|[1-9]\d?(?:\.\d)?)\s*\/\s*(?:100|10|5)(?![\d/])|(?:[+$฿€¥]\s*)?[\d\u0E50-\u0E59]+(?:[.,][\d\u0E50-\u0E59]+)*(?:\s*(?:ล้าน|แสน|หมื่น|พัน))?\s*(?:%|เปอร์เซ็นต์|percent(?![A-Za-z])|เท่าตัว|เท่า|[xX](?![A-Za-z])|บาท|ดอลลาร์|ล้าน|แสน|หมื่น|พัน|[KMkm](?![A-Za-z])|วินาที|วิ(?![\u0E00-\u0E7F])|นาที|ชั่วโมง|ชม\.?|วัน|สัปดาห์|อาทิตย์|เดือน|ปี|ยอดวิว|วิว|คน|ฟอล|ผู้ติดตาม|ไลก์|แชร์|คลิก|ออเดอร์|ชิ้น|เล่ม|กล่อง|ขวด|คะแนน|แต้ม|ดาว|ข้อผิดพลาด|ขั้นตอน|สเต็ป|ข้อ|เทคนิค|วิธี|สิ่ง|อย่าง|เคล็ดลับ|กฎ|สูตร|อันดับ|กิโลกรัม|กิโล|กก\.?|กรัม|แคลอรี่|แคล|kcal(?![A-Za-z])|dB(?![A-Za-z])|LUFS(?![A-Za-z]))?)/giu;

const MEANINGFUL_UNIT_RE =
  /(?:%|เปอร์เซ็นต์|percent|เท่าตัว|เท่า|[xX]|บาท|ดอลลาร์|ล้าน|แสน|หมื่น|พัน|[KMkm]|วินาที|วิ|นาที|ชั่วโมง|ชม\.?|วัน|สัปดาห์|อาทิตย์|เดือน|ปี|ยอดวิว|วิว|คน|ฟอล|ผู้ติดตาม|ไลก์|แชร์|คลิก|ออเดอร์|ชิ้น|เล่ม|กล่อง|ขวด|คะแนน|แต้ม|ดาว|ข้อผิดพลาด|ขั้นตอน|สเต็ป|ข้อ|เทคนิค|วิธี|สิ่ง|อย่าง|เคล็ดลับ|กฎ|สูตร|อันดับ|กิโลกรัม|กิโล|กก\.?|กรัม|แคลอรี่|แคล|kcal|dB|LUFS|[+$฿€¥]|\/(?:100|10|5)$)/iu;

const PRECEDING_NON_STAT_PREFIX_RE =
  /(?:พ\.ศ\.|ค\.ศ\.|ปี|วันที่|ตอนที่|ตอน|EP\.?|ภาค|ครั้งที่|รอบที่|ลำดับที่|หน้า|สาย|เลขที่|ซอย|หมู่ที่?|ตึก|ชั้น|ห้อง|ตี|เวลา|บ่าย)\s*$/iu;

const FOLLOWING_NON_STAT_SUFFIX_RE =
  /^\s*(?:โมง|ทุ่ม|น\.|ม\.ค\.|ก\.พ\.|มี\.ค\.|เม\.ย\.|พ\.ค\.|มิ\.ย\.|ก\.ค\.|ส\.ค\.|ก\.ย\.|ต\.ค\.|พ\.ย\.|ธ\.ค\.|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม)/u;

const PEOPLE_ONLY_UNIT_RE = /^[\d\u0E50-\u0E59.,]+คน$/u;
const TIER4_UNIT_RE = /(?:%|เปอร์เซ็นต์|percent|เท่าตัว|เท่า|[xX]|[+$฿€¥]|บาท|ดอลลาร์|ดาว|คะแนน|แต้ม|\/(?:5|10|100)$)/iu;
const TIER3_UNIT_RE = /(?:ล้าน|แสน|หมื่น|พัน|[KMkm]|ยอดวิว|วิว|คน|ฟอล|ผู้ติดตาม|ไลก์|แชร์|คลิก|ออเดอร์|dB|LUFS)/iu;
const TIER2_UNIT_RE = /(?:วินาที|วิ|นาที|ชั่วโมง|ชม\.?|วัน|สัปดาห์|อาทิตย์|เดือน|ปี|ชิ้น|เล่ม|กล่อง|ขวด|กิโลกรัม|กิโล|กก\.?|กรัม|แคลอรี่|แคล|kcal)/iu;

function toAsciiDigits(raw: string): string {
  return raw.replace(/[\u0E50-\u0E59]/gu, (ch) => String(ch.charCodeAt(0) - 0x0e50));
}

function parseLeadingNumber(valueText: string): number {
  const ascii = toAsciiDigits(valueText);
  const numMatch = ascii.match(/[\d,]+(?:\.\d+)?/);
  if (!numMatch) return Number.NaN;
  return Number(numMatch[0].replace(/,/g, ""));
}

function scoreStatMatchTier(valueText: string): number {
  if (TIER4_UNIT_RE.test(valueText)) return 4;
  if (TIER3_UNIT_RE.test(valueText)) return 3;
  if (TIER2_UNIT_RE.test(valueText)) return 2;
  return 1;
}

export function compactStatValue(text: string): string {
  return text.replace(/\s+/gu, "").replace(/(?:เปอร์เซ็นต์|percent)$/iu, "%");
}

// An automatic single-value card cannot faithfully represent a question,
// a denied claim or two competing amounts. Keep those in the narration.
export function isAmbiguousStatCaption(text: string): boolean {
  if (/[?？]|ไม่ได้|ไม่ใช่|ไม่ถึง|ไม่เกิน|ไม่ลด|ไม่เพิ่ม|ไม่รับประกัน|ยังไม่|\b(?:not|never)\b/iu.test(text)) return true;
  let metrics = 0;
  for (const match of text.matchAll(STAT_CANDIDATE_RE)) {
    if (MEANINGFUL_UNIT_RE.test(match[0]) && ++metrics > 1) return true;
  }
  return false;
}

export type StatCallout = Pick<StatCardItem, "valueText" | "labelText" | "aboveText">;

/** Words that only join: "ใน 12 เดือน" does not say what takes twelve months. */
const JOINING_LABEL_RE = /^(?:ก็|แค่|เพียง|คือ|ที่|ของ|ภายใน|ใน|จาก|ถึง|ต่อ|กับ|และ|หรือ|แต่|แล้ว|อีก|ทั้ง|เป็น|มี|ได้|จะ|ให้|ว่า|โดย|ด้วย|เพราะ|เมื่อ|ตอน|เอา|ไป|มา|อยู่|เกือบ|กว่า|ราว|ราวๆ|ประมาณ|ตั้ง|นี้|นั้น|นี่|นั่น|เลย|เอง|ครับ|ค่ะ|คะ|นะ|\s|\b(?:in|at|on|of|for|to|and|or|but|just|only|the|a|an|is|about)\b)+$/iu;

/** The start of a text up to its last whole word within `max` letters. */
function wholeWords(text: string, max: number): string {
  let end = 0;
  for (const { index, segment } of new Intl.Segmenter("th", { granularity: "word" }).segment(text)) {
    if (index + segment.length > max) break;
    end = index + segment.length;
  }
  return text.slice(0, end || max);
}

const LABEL_START_RE = /^[!?:;,\-–—·•]+/u;
const LABEL_EDGE_RE = /^[!?:;,\-–—·•]+|[!?:;,\-–—·•]+$/gu;

/**
 * Extracts a `{ valueText, labelText }` callout from a caption string when it contains a salient
 * number/statistic and enough surrounding context for a concise label.
 *
 * Scans all numeric candidates in the caption (skipping stray calendar dates, Buddhist/Gregorian
 * years, clock times, episode/chapter ordinals, and bare single digits) and picks the highest-signal
 * creator metric (percentage, multiplier, currency, rating, views, people scale, duration, or list count).
 */
export function extractStatCalloutFromText(rawText: string, look?: Look): StatCallout | null {
  const text = (rawText || "").replace(/\s+/g, " ").trim();
  if (!text) return null;

  let best: { callout: StatCallout; tier: number } | null = null;

  for (const match of text.matchAll(STAT_CANDIDATE_RE)) {
    const rawMatched = match[0];
    const matchIndex = match.index;
    if (!rawMatched || matchIndex === undefined) continue;

    const compactRaw = rawMatched.replace(/\s+/g, "").trim();
    if (!compactRaw) continue;

    const before = text.slice(0, matchIndex).trim();
    let after = text.slice(matchIndex + rawMatched.length).trim();

    // Reject numbers embedded in clock times (14:30) or ISO/slash dates (2026-12-03, 15/03/2026)
    const isRatingFraction = RATING_FRACTION_RE.test(toAsciiDigits(compactRaw));
    if (!isRatingFraction) {
      if (/[:/-]\s*$/u.test(before) || /^\s*[:/-]\d/u.test(after)) continue;
    } else {
      const [numPart, denPart] = toAsciiDigits(compactRaw).split("/");
      const numVal = Number(numPart);
      const denVal = Number(denPart);
      if (!Number.isFinite(numVal) || !Number.isFinite(denVal) || numVal <= 0 || numVal > denVal) {
        continue;
      }
    }

    // Reject stray dates, years, clock times, and episode/chapter ordinals
    if (FOLLOWING_NON_STAT_SUFFIX_RE.test(after)) continue;
    const hasHardMetricSymbol = /(?:%|เปอร์เซ็นต์|percent|[+$฿€¥]|บาท|ดอลลาร์|เท่า|[xX])/iu.test(compactRaw);
    if (!hasHardMetricSymbol && PRECEDING_NON_STAT_PREFIX_RE.test(before)) continue;

    const asciiCompact = toAsciiDigits(compactRaw);
    const numericDigits = asciiCompact.replace(/[^\d]/g, "");
    if (!numericDigits) continue;

    const hasUnitOrSymbol = MEANINGFUL_UNIT_RE.test(compactRaw);
    const numValue = parseLeadingNumber(compactRaw);

    if (!hasUnitOrSymbol) {
      // Bare unitless numbers: reject single digits, bare 2-3 digit ordinals/house numbers,
      // and 4-digit Gregorian/Buddhist years (1900..2150, 2400..2650). Only accept comma-formatted
      // large figures (e.g. "10,000").
      const hasComma = compactRaw.includes(",");
      const isYearLike =
        !hasComma
        && numericDigits.length === 4
        && ((numValue >= 1900 && numValue <= 2150) || (numValue >= 2400 && numValue <= 2650));
      if (isYearLike || !hasComma || numericDigits.length < 4) {
        continue;
      }
    }

    // Avoid triggering on everyday small people counts in storytelling ("เพื่อน 2 คน", "เรา 2 คน")
    if (PEOPLE_ONLY_UNIT_RE.test(compactRaw) && Number.isFinite(numValue) && numValue < 10) {
      continue;
    }

    // Normalize spelled-out Thai/English percent into compact "%" for crisp badge layout
    const valueText = compactStatValue(compactRaw);

    // "ได้ 18,250 บาท เอาไป | เที่ยวญี่ปุ่น": the start of the next phrase says nothing about the amount.
    if (isCurrentLook(look) && before && (JOINING_LABEL_RE.test(after) || !/[\p{L}\p{N}]/u.test(after))) after = "";
    const combinedLabel = [before, after]
      .filter((part) => part.length > 0)
      .join(" ")
      .replace(LABEL_EDGE_RE, "")
      .trim();

    if (combinedLabel.length < 2) continue;

    const maxLabelChars = 28;
    const labelText = combinedLabel.length > maxLabelChars
      ? `${(isCurrentLook(look) ? wholeWords(combinedLabel, maxLabelChars - 1) : combinedLabel.slice(0, maxLabelChars - 1)).trim()}…`
      : combinedLabel;

    const tier = scoreStatMatchTier(valueText);
    if (!best || tier > best.tier) {
      const above = before.replace(LABEL_EDGE_RE, "").length ? before.replace(LABEL_START_RE, "") : "";
      const aboveText = labelText.slice(0, above.length);
      best = { callout: { valueText, labelText, ...(aboveText ? { aboveText } : {}) }, tier };
    }
  }

  return best?.callout ?? null;
}

type CardShot = OverlayShot & {
  motionTemplate?: {
    props?: { copySource?: string; title?: string; badgeText?: string; items?: string[]; leftText?: string; rightText?: string };
  } | null;
};

function shownMotionCards({ motionCards, shots }: PlanStatCardsOptions): ShownMotionCard[] {
  if (motionCards) return [...motionCards];
  if (!Array.isArray(shots)) return [];
  return (shots as readonly CardShot[]).flatMap(shot => {
    const props = shot?.brollEnabled === false ? undefined : shot?.motionTemplate?.props;
    if (props?.copySource !== "script") return [];
    const texts = [props.title, props.badgeText, ...props.items ?? [], props.leftText, props.rightText]
      .flatMap(text => text ? [{ text }] : []);
    return [{ startMs: shot.startMs ?? (shot.start ?? 0) * 1000, endMs: shot.endMs ?? (shot.end ?? 0) * 1000, texts }];
  });
}

/** One spelling for an amount: "1,290 บาท", "1290บาท" and "฿1,290" are the same, "12,90" and "1.290" are not. */
const amountKey = (raw: string) => toAsciiDigits(raw).toLowerCase()
  .replace(/(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d,])/gu, number => number.replace(/,/gu, ""))
  .replace(/(?<=\d[.,]?)\s+(?=\d)/gu, "|").replace(/\s+/gu, "")
  .replace(/เปอร์เซ็นต์|percent/gu, "%")
  .replace(/฿(\d[\d.,]*(?:ล้าน|แสน|หมื่น|พัน|[km](?![a-z]))?)(?:บาท)?|(?<=\d)฿/gu, (_, amount = "") => `${amount}บาท`);

/** Whether `text` shows this amount. "20บาท" is not shown by "120 บาท". */
export function showsAmount(text: string, valueText: string): boolean {
  const shown = amountKey(text), amount = amountKey(valueText);
  for (let at = shown.indexOf(amount); at >= 0; at = shown.indexOf(amount, at + 1)) {
    if (!/\d[.,]?$/u.test(shown.slice(0, at)) && !/^[.,]?\d/u.test(shown.slice(at + amount.length))) return true;
  }
  return false;
}

/** A longer wait than this would show the amount well after it is said. */
const LONGEST_WAIT_MS = 400;
/**
 * The part of a number card's time without the words of a motion card below it: it comes in once the
 * card before it has gone, and leaves before the next one. Null when that is too late or too short.
 */
function clearOfCards(cards: readonly ShownMotionCard[], startMs: number, endMs: number): { fromMs: number; endMs: number } | null {
  let fromMs = startMs, toMs = endMs;
  for (const card of cards) {
    const goneMs = Math.round(card.goneMs ?? card.endMs), cameMs = Math.round(card.startMs);
    if (!card.texts?.length || goneMs <= startMs || cameMs >= endMs) continue;
    if (cameMs <= startMs) fromMs = Math.max(fromMs, goneMs);
    else toMs = Math.min(toMs, cameMs);
  }
  return fromMs - startMs <= LONGEST_WAIT_MS && toMs - fromMs >= 700 ? { fromMs, endMs: toMs } : null;
}

/** The words left beside a split amount are a label only when they name something:
 * not a closing particle of another sentence, and not a lone joining word. */
const NOT_A_LABEL_RE = /(?:ครับ|คับ|ค่ะ|คะ|นะ|จ้า|จ้ะ)$|^(?:และ|หรือ|แต่|ก็|คือ|ที่|ของ|ได้|มี|เป็น|กับ|แล้ว|แค่|เพียง|and|or|the|is)$/iu;

/** A word-count editor can put a short label and its entire amount in
 * separate captions. Reconstruct only an exact pair for display planning,
 * without changing the source captions, timing, or per-word overrides. */
function joinedStatBeat(first: StatCaptionInput, second: StatCaptionInput): StatCaptionInput | null {
  if (second.startMs - first.endMs > 120 || first.endMs <= first.startMs || second.endMs <= second.startMs) return null;
  if (typeof first.text !== "string" || typeof second.text !== "string") return null;
  const left = first.text.trim();
  const right = second.text.trim();
  if (!left || !right || /[.!?…]$/u.test(left)) return null;
  const text = left + " " + right;
  const stat = extractStatCalloutFromText(text, 2);
  if (!stat || /[0-9๐-๙]/u.test(stat.labelText) || NOT_A_LABEL_RE.test(stat.labelText) || JOINING_LABEL_RE.test(stat.labelText)) return null;
  const matches = (label: string, amount: string) =>
    label.replace(/\s+/gu, " ") === stat.labelText && compactStatValue(amount) === stat.valueText;
  // "ปิดให้จบ | ใน 12 เดือน": the amount has only a joining word of its own, so it takes the phrase before it.
  const own = extractStatCalloutFromText(right, 2);
  const leans = own?.valueText === stat.valueText && own.labelText === own.aboveText?.trim() && JOINING_LABEL_RE.test(own.labelText)
    && !stat.labelText.endsWith("…");
  return leans || matches(left, right) || matches(right, left)
    // Such a card comes in with its amount, or just early enough to be read: the phrase was a caption already.
    ? { text, startMs: leans ? Math.max(first.startMs, Math.min(second.startMs, second.endMs - 1200)) : first.startMs, endMs: second.endMs } : null;
}

/** A label that starts with one of these is about the amount itself and needs nothing before it. */
const OPENS_LABEL_RE = /^(?:ราคา|ยอด|รวม|ทั้งหมด|เหลือ|ลด|กำไร|ขาดทุน|ทุน|ต้นทุน|ประหยัด|เพียง|แค่|ตอนนี้|วันนี้|เดือน|ปี|วัน|สัปดาห์|ชั่วโมง|ครบ|ค่า|เงิน|งบ|ราย(?:ได้|จ่าย)|ดอกเบี้ย|ส่วนลด|โค้ด|แต่|และ|หรือ|แล้ว|ถ้า|ใช้|โต|เพิ่ม|ขาย|ซื้อ|จ่าย|เก็บ|ออม|อายุ|นาน|จาก|[A-Za-z])/u;
/** Such words stand in the middle of a phrase themselves. */
const MID_PHRASE_RE = /^(?:สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ที่|ให้|ขึ้น|ลง|ไป|มา|ไว้|ของ|ได้|ด้วย|ใน|กับ|ว่า|และ|หรือ|ๆ)/u;
/** "ผู้สูงอายุ | ไทยมีมากกว่า 13 ล้านคน": cut off from its first words a label can say something else, so they come back when there is room. */
function wholeLabel(stat: StatCallout, before: StatCaptionInput | undefined, startMs: number): StatCallout {
  const lead = typeof before?.text === "string" ? before.text.trim() : "";
  if (!lead || !stat.aboveText || !stat.labelText.startsWith(stat.aboveText) || stat.labelText.endsWith("…") || OPENS_LABEL_RE.test(stat.labelText) || MID_PHRASE_RE.test(lead)
    || startMs - before!.endMs > 120 || /[0-9๐-๙.!?…]|(?:ครับ|คับ|ค่ะ|คะ|นะ|จ้า|จ้ะ|เลย|แล้ว)$/u.test(lead) || lead.length + 1 + stat.labelText.length > 28) return stat;
  return { ...stat, labelText: `${lead} ${stat.labelText}`, aboveText: `${lead} ${stat.aboveText}` };
}

type StatBeat = { index: number; joined: boolean; caption: StatCaptionInput };

/** The captions as the viewer hears them: a label and its amount count as one beat. */
function statBeats(captions: readonly StatCaptionInput[]): StatBeat[] {
  const beats: StatBeat[] = [];
  const join = (i: number) => captions[i] && captions[i + 1] ? joinedStatBeat(captions[i], captions[i + 1]) : null;
  for (let i = 0; i < captions.length; i++) {
    const pair = join(i);
    // "20 บาท | ครบปีได้ | 7,300 บาท": the middle words belong to the amount after them.
    const labelled = pair && !(/[0-9๐-๙]/u.test(captions[i].text) && join(i + 1));
    beats.push({ index: i, joined: Boolean(labelled), caption: labelled ? pair : captions[i] });
    if (labelled) i++;
  }
  return beats;
}

/** What a sum comes to: a total, what is left, what a month or a year makes of it. */
const RESULT_RE = /รวม|ทั้งหมด|ทั้งสิ้น|สรุป|ครบ(?=\s*(?:ปี|เดือน|หนึ่ง|[0-9๐-๙]))|เหลือ|เงินเก็บ|คุ้มทุน|คืนทุน|เท่ากับ|กลายเป็น|\b(?:total|adds up|left over)\b/iu;
/** These name a result only when no amount comes after them. */
const LAST_RESULT_RE = /ประหยัด|กำไร|เก็บได้|\b(?:save|profit)\b/iu;
const MONEY_RE = /[$฿€¥]|บาท|ดอลลาร์/u;
const SPAN_RESULT_RE = /(?:ปี|เดือน)(?:หนึ่ง|นึง)|ทั้งปี|ปีละ|\b(?:a|per) year\b/iu;
const SCALES: Record<string, number> = { ล้าน: 1e6, แสน: 1e5, หมื่น: 1e4, พัน: 1e3, k: 1e3, m: 1e6 };

/** "1.1 ล้านบาท" → 1,100,000 of "money". */
function amountOf(valueText: string): { size: number; unit: string } {
  const [, scale = "", rest = ""] = /^[^\d]*[\d.,]+(ล้าน|แสน|หมื่น|พัน|[km](?![a-z]))?(.*)$/iu.exec(toAsciiDigits(valueText)) ?? [];
  return { size: parseLeadingNumber(valueText) * (SCALES[scale.toLowerCase()] ?? 1), unit: MONEY_RE.test(valueText) ? "money" : rest };
}

/**
 * The beat with the number the viewer waits for: what the sum comes to. It says so itself or in the
 * words right around it, or it is the last and largest of its kind. Undefined without one.
 */
function resultBeat(beats: readonly StatBeat[], captions: readonly StatCaptionInput[]): StatBeat | undefined {
  const amounts = beats.flatMap((beat) => {
    if (typeof beat.caption?.text !== "string" || isAmbiguousStatCaption(beat.caption.text)) return [];
    const stat = extractStatCalloutFromText(beat.caption.text, 2);
    return stat ? [{ beat, ...amountOf(stat.valueText) }] : [];
  });
  if (amounts.length < 2) return undefined;
  // Words next to it count when they are said in one breath and are not about an amount of their own.
  const near = (from: number, to: number) => {
    const text = captions[from]?.text, gap = (captions[to]?.startMs ?? 0) - (captions[from]?.endMs ?? 0);
    return { text: typeof text === "string" && !/[0-9๐-๙]/u.test(text) ? text : "", gap };
  };
  const says = ({ beat, unit }: typeof amounts[number], i: number) => {
    const last = beat.index + (beat.joined ? 1 : 0), before = near(beat.index - 1, beat.index);
    const after = captions[last + 1], next = typeof after?.text === "string" && after.startMs - captions[last].endMs <= 400 ? after.text.trim() : "";
    const said = `${before.gap <= 400 ? before.text : ""} ${beat.caption.text}`;
    return RESULT_RE.test(said) || i === amounts.length - 1 && LAST_RESULT_RE.test(said) || unit === "money" && SPAN_RESULT_RE.test(said)
      || /^(?:ก็|แล้วก็|จึง)/u.test(next) && !/[0-9๐-๙]/u.test(next) && RESULT_RE.test(next);
  };
  return amounts.findLast((amount, i) => {
    const same = amounts.filter((other) => other !== amount && other.unit === amount.unit);
    return says(amount, i) || same.length > 0 && same.every((other) => amounts.indexOf(other) < i && other.size < amount.size);
  })?.beat;
}

/**
 * Plans non-overlapping animated stat callout cards across a caption timeline.
 */
export function planStatCardsForCaptions(
  captions: readonly StatCaptionInput[],
  opts: PlanStatCardsOptions = {},
): StatCardItem[] {
  if (!opts.enabled || !Array.isArray(captions) || captions.length === 0) {
    return [];
  }

  const current = isCurrentLook(opts.look);
  // Keep dates, elapsed time and counts inside the narration in story-led clips.
  // Explicitly placed graphics are independent of this automatic planner.
  if (current && narrativeMotionDirection(captions.map((c) => c?.text).join(" "))) return [];

  const headlineHookEndMs = typeof opts.headlineHookEndMs === "number" && opts.headlineHookEndMs > 0
    ? opts.headlineHookEndMs
    : 0;
  const beats = current ? statBeats(captions) : captions.map((caption, index) => ({ index, joined: false, caption }));
  // A short clip built on two amounts shows both. Each needs a full reading beat and
  // they must differ. Keep normal pacing elsewhere.
  const lastEnd = Math.max(...captions.map(c => c?.endMs ?? 0));
  const short = current && lastEnd <= 6000 && (opts.totalDurationMs ?? lastEnd) <= 6000;
  const amounts = short ? beats.filter(({ caption }) => typeof caption?.text === "string" && extractStatCalloutFromText(caption.text)) : [];
  const comparison = amounts.length === 2 && amounts[1].caption.startMs >= amounts[0].caption.endMs
    && amounts.every(({ caption }) => caption.endMs - caption.startMs >= 1500);
  const minGapMs = typeof opts.minGapMs === "number" && opts.minGapMs >= 0
    ? opts.minGapMs
    : comparison ? 0 : 3_000;
  const maxCards = typeof opts.maxCards === "number" && opts.maxCards > 0
    ? Math.floor(opts.maxCards)
    : 4;

  const cards: StatCardItem[] = [];
  const zones = current ? overlayFaceZones(opts.shots) : [];
  const motionCards = current ? shownMotionCards(opts) : [];
  // In a longer clip a joined beat only fills free time: it never takes the place of an
  // amount whose caption already carries its own label.
  // The number a sum comes to goes before all others.
  const result = current && !comparison ? resultBeat(beats, captions) : undefined;
  const others = beats.filter(beat => beat !== result);
  const queue = [...result ? [result] : [], ...short ? others : [...others.filter(beat => !beat.joined), ...others.filter(beat => beat.joined)]];

  for (const { index: i, joined, caption: cap } of queue) {
    if (cards.length >= maxCards) break;
    if (!cap || typeof cap.text !== "string") continue;

    // Avoid overlapping the opening headline hook
    if (headlineHookEndMs > 0 && cap.startMs < headlineHookEndMs) continue;
    // Compare on the same millisecond grid: adjacent frames at 24/30/60fps
    // may otherwise look like a sub-millisecond overlap.
    const startMs = Math.max(0, Math.round(cap.startMs));
    const found = extractStatCalloutFromText(cap.text, opts.look);
    const extracted = found && current && !joined ? wholeLabel(found, captions[i - 1], cap.startMs) : found;
    if (!extracted || (current && (isAmbiguousStatCaption(cap.text) || JOINING_LABEL_RE.test(extracted.labelText)))) continue;
    if (comparison && opts.minGapMs === undefined && cards[0]?.valueText === extracted.valueText) continue;

    const rawDuration = cap.endMs - cap.startMs;
    if (rawDuration < 700) continue;

    // Its caption comes back when the card goes. A rest too short to read stays with the card.
    const longestMs = current && rawDuration < 3800 ? 3800 : 3200;
    const durationMs = Math.min(Math.max(rawDuration, 1200), longestMs);
    const fullEndMs = Math.max(startMs + 700, Math.round(Math.min(cap.endMs, startMs + durationMs)));
    const clear = opts.motionCards && current ? clearOfCards(motionCards, startMs, fullEndMs) : { fromMs: startMs, endMs: fullEndMs };
    // Without room between two cards the amount stays in its caption.
    if (!clear) continue;
    const { endMs } = clear;

    if (current
      ? !cards.every(card => startMs - card.endMs >= minGapMs || card.startMs - endMs >= minGapMs)
      : cap.startMs - (cards.at(-1)?.endMs ?? -Infinity) < minGapMs) continue;

    // The picture is already a card about this amount.
    if (motionCards.some(card => card.startMs < endMs && card.endMs > startMs
      && [...card.texts?.map(({ text }) => text) ?? [], ...card.said ?? []].some(text => showsAmount(text, extracted.valueText)))) continue;

    const faces = facesDuringOverlay(zones, startMs, endMs);
    // Reserve 16% either side for the rim, entrance overshoot and a wrapped
    // label. If every band is occupied, leave the original caption in place.
    const presenter = current && opts.presenterTurns?.some(turn => turn.startMs < endMs && turn.endMs > startMs);
    // Over a drawing it stands below it, in the place of its own caption.
    const drawnTo = Math.max(0, ...motionCards.map(card => card.startMs < endMs && card.endMs > startMs ? card.drawnTo ?? 0 : 0));
    if (drawnTo && extracted.labelText.endsWith("…")) continue;
    const topPercent = (presenter ? ABOVE_PRESENTER : drawnTo ? BELOW_DRAWING.filter(center => center - 13 >= drawnTo) : STAT_CENTERS).find(center => faces.every(face =>
      center + 16 <= face.y * 100 || center - 16 >= (face.y + face.height) * 100));
    if (topPercent === undefined) continue;
    cards.push({
      id: `stat-${i}-${startMs}`,
      valueText: extracted.valueText,
      labelText: extracted.labelText,
      ...(current && extracted.aboveText ? { aboveText: extracted.aboveText } : {}),
      startMs,
      endMs,
      ...(clear.fromMs > startMs ? { waitMs: clear.fromMs - startMs } : {}),
      ...(topPercent === STAT_CARD_DEFAULT_TOP_PERCENT ? {} : { topPercent }),
      ...(opts.accentColor ? { accentColor: opts.accentColor } : {}),
      ...lookField(opts.look),
    });
  }

  return cards.sort((a, b) => a.startMs - b.startMs);
}

export const STAT_CARD_DEFAULT_TOP_PERCENT = 50;
const FIRST_LOOK_TOP_PERCENT = 18;
export const statCardTop = (card: StatCardItem) =>
  card.topPercent ?? (isCurrentLook(card.look) ? STAT_CARD_DEFAULT_TOP_PERCENT : FIRST_LOOK_TOP_PERCENT);
/** Above the face of a presenter, where the title stands too. */
const ABOVE_PRESENTER = [17];
const BELOW_DRAWING = [67];
const STAT_CENTERS = [STAT_CARD_DEFAULT_TOP_PERCENT, 45, 55, 40, 60, 35, 65, 30, 70, 25, 20];

export const STAT_CARD_ZERO_MATCH_HINT =
  "ขึ้นอัตโนมัติเฉพาะซับที่มีตัวเลข เช่น 300%, 5 เท่า, 10,000 บาท";

export type StatCardToggleStatus = {
  count: number;
  hasMatches: boolean;
  badgeText: string;
  helperText: string | null;
};

export type EditorStatCardsPlanInput = {
  captions: readonly StatCaptionInput[];
  enabled: boolean;
  subtitlesVisible?: boolean;
  headlineHookEndMs?: number;
  totalDurationMs?: number;
  shots?: readonly OverlayShot[];
  motionCards?: readonly ShownMotionCard[] | null;
  presenterTurns?: PlanStatCardsOptions["presenterTurns"];
  accentColor?: string;
  look?: Look;
};

export type EditorStatCardsPlan = {
  /** All stat cards that qualify from the current captions and headline hook timing. */
  detectedCards: StatCardItem[];
  /** Stat cards that should render in preview and export (empty when toggle or subtitle layer is off). */
  activeCards: StatCardItem[];
  /** Live toggle feedback computed from `detectedCards`. */
  status: StatCardToggleStatus;
};

/**
 * Finds the active stat card at `timeMs` using the same `[startMs, endMs)` interval check
 * in both Remotion `StatCardOverlay` and the Web Editor `StatCardPreview`.
 */
export function findActiveStatCard(
  cards: readonly StatCardItem[],
  timeMs: number,
): StatCardItem | null {
  if (!cards || cards.length === 0 || !Number.isFinite(timeMs)) return null;
  return cards.find((card) => timeMs >= card.startMs && timeMs < card.endMs) ?? null;
}

/**
 * Formats the live match-count status shown beside/under the Stat Cards toggle.
 */
export function formatStatCardToggleStatus(
  plannedCards: readonly StatCardItem[],
): StatCardToggleStatus {
  const count = plannedCards.length;
  if (count > 0) {
    return {
      count,
      hasMatches: true,
      badgeText: `พบ ${count} จุด`,
      helperText: null,
    };
  }
  return {
    count: 0,
    hasMatches: false,
    badgeText: "ไม่พบตัวเลขในซับ",
    helperText: STAT_CARD_ZERO_MATCH_HINT,
  };
}

/**
 * Plans stat cards for the Web Editor using the exact same `planStatCardsForCaptions` planner
 * that Remotion runs during export, while also computing the live match count regardless of
 * whether the toggle is currently enabled.
 */
export function planEditorStatCards({
  captions,
  enabled,
  subtitlesVisible = true,
  headlineHookEndMs = 0,
  totalDurationMs,
  shots,
  motionCards,
  presenterTurns,
  accentColor = "#FFE500",
  look,
}: EditorStatCardsPlanInput): EditorStatCardsPlan {
  const resolvedAccent = accentColor || "#FFE500";
  const detectedCards = planStatCardsForCaptions(captions, {
    enabled: true,
    look,
    headlineHookEndMs,
    totalDurationMs,
    shots,
    motionCards,
    presenterTurns,
    accentColor: resolvedAccent,
  });
  const activeCards = enabled && subtitlesVisible ? detectedCards : [];
  return {
    detectedCards,
    activeCards,
    status: formatStatCardToggleStatus(detectedCards),
  };
}
