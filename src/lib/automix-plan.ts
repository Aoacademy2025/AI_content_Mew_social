// Auto Mix source planning — pure, no I/O.
//
// The old Automix was video-FIRST-fallback: images/AI were fetched only for keywords
// that found ZERO video, so with the default providers it always collapsed to 100%
// video. These helpers instead pre-assign each b-roll PIECE a source by weight, so the
// pipeline fetches a real, interleaved mix (default video:photo:ai = 3:2:1) across a
// cadence-capped number of pieces — video/photo are free, AI (paid) gets the smallest
// share by default.

export type AutoMixSource = "video" | "photo" | "ai";
export type AutoMixExtendedSource = AutoMixSource | "motion";
export type AutoMixWeights = { video: number; photo: number; ai: number };

/** Parse the exact new-image ceiling approved in Render Receipt. Fail closed:
 * strings, fractions, negatives and out-of-range numbers are not equivalent to
 * an unlimited budget. Public API/worker seams share this parser. */
export function parseAutoMixReceiptImageCeiling(value: unknown): number | null {
  return typeof value === "number"
    && Number.isInteger(value)
    && value >= 0
    && value <= 60
    ? value
    : null;
}

/** Product-level lazy trigger for Content Preflight. Loading the Brand Library
 * is cheap and independent; semantic scene analysis begins only when an AI
 * visual path, explicit settings, an established immutable pin, or a picker
 * that is already on screen and waiting for the analysis needs it. */
export function shouldLoadBrandVisualContext(input: {
  brollSource: string;
  mixPreset: string;
  hasPersistedVisualPin: boolean;
  settingsOpen: boolean;
  /**
   * Wave 1b (#430): a LIBRARY user — every plan, FREE included — is already
   * being offered a brand picker that this analysis is what unlocks. Before
   * wave 1b the pinning cohort always had an AI source or a pin, so one of the
   * triggers above was always true for anyone who could choose; a FREE account
   * on stock B-roll with no pin has none of them and would sit under
   * "กำลังวิเคราะห์เนื้อหาปัจจุบันก่อนเปิดให้เลือกแบรนด์" forever.
   *
   * It is deliberately the picker being VISIBLE, not bare library access: the
   * analysis is one managed text call (bounded per account by
   * `reserveAiTextCall` and cached per project + source hash), so it is spent
   * for an account that is being shown a choice, not for every editor session.
   */
  libraryPickerVisible: boolean;
}): boolean {
  return input.hasPersistedVisualPin
    || input.settingsOpen
    || input.libraryPickerVisible
    || input.brollSource === "kie-image"
    || ((input.brollSource === "automix" || input.brollSource === "auto-mix")
      && input.mixPreset !== "free");
}

/**
 * Product default for a brand-new paid project. This is deliberately separate
 * from the legacy managed-KIE/internal-tester gate: that gate controls old
 * provider tooling, while the public Hero/Brand Visual policies decide whether
 * the recommended AutoMix can actually generate an AI slot.
 *
 * Existing projects never call this as a migration. Their persisted Mix Preset
 * remains authoritative.
 */
export function shouldDefaultToRecommendedAutoMix(input: {
  effectivePlan: string | null | undefined;
  heroAiImageEligible: boolean;
  brandVisualAllowed: boolean;
}): boolean {
  const paidPlan = input.effectivePlan === "PRO" || input.effectivePlan === "BUSINESS";
  return paidPlan && (input.heroAiImageEligible || input.brandVisualAllowed);
}

/**
 * Assign a source to each of `n` pieces by weight, smoothly interleaved (not blocked).
 * Sources with weight 0 never appear. If every weight is 0, returns all "video"
 * (a usable default — never empty/undefined entries). Uses a deficit-based weighted
 * round-robin so e.g. 6 pieces @ 3:2:1 → [video, photo, video, ai, photo, video].
 */
export function planAutoMixSources(n: number, weights: AutoMixWeights): AutoMixSource[] {
  const count = Math.max(0, Math.floor(n));
  if (count === 0) return [];
  const entries = ([
    ["video", Math.max(0, weights.video)],
    ["photo", Math.max(0, weights.photo)],
    ["ai", Math.max(0, weights.ai)],
  ] as [AutoMixSource, number][]).filter(([, w]) => w > 0);
  if (entries.length === 0) return Array.from({ length: count }, () => "video" as AutoMixSource);

  const total = entries.reduce((a, [, w]) => a + w, 0);
  // AutoMix must be an actual mix when there are enough slots. Reserve one slot
  // for every enabled source, then distribute the remainder by weight. This keeps
  // a short three-piece AutoMix from silently collapsing to video+photo only.
  if (count >= entries.length) {
    const target: Record<AutoMixSource, number> = { video: 0, photo: 0, ai: 0 };
    for (const [source] of entries) target[source] = 1;
    const remaining = count - entries.length;
    const extras: Record<AutoMixSource, number> = { video: 0, photo: 0, ai: 0 };
    for (let i = 0; i < remaining; i += 1) {
      let best = entries[0][0];
      let bestDeficit = -Infinity;
      for (const [source, weight] of entries) {
        const deficit = ((i + 1) * weight) / total - extras[source];
        if (deficit > bestDeficit) {
          bestDeficit = deficit;
          best = source;
        }
      }
      extras[best]++;
      target[best]++;
    }

    const served: Record<AutoMixSource, number> = { video: 0, photo: 0, ai: 0 };
    const mixed: AutoMixSource[] = [];
    for (let i = 0; i < count; i += 1) {
      let best = entries[0][0];
      let bestDeficit = -Infinity;
      for (const [source] of entries) {
        const deficit = ((i + 1) * target[source]) / count - served[source];
        if (deficit > bestDeficit) {
          bestDeficit = deficit;
          best = source;
        }
      }
      mixed.push(best);
      served[best]++;
    }
    return mixed;
  }

  const served: Record<AutoMixSource, number> = { video: 0, photo: 0, ai: 0 };
  const out: AutoMixSource[] = [];
  for (let i = 0; i < count; i++) {
    let best: AutoMixSource = entries[0][0];
    let bestDeficit = -Infinity;
    for (const [src, w] of entries) {
      // ideal cumulative count after i+1 picks = (i+1)*w/total; pick the most-behind source
      const deficit = ((i + 1) * w) / total - served[src];
      if (deficit > bestDeficit) { bestDeficit = deficit; best = src; }
    }
    out.push(best);
    served[best]++;
  }
  return out;
}

/**
 * Cap the paid "ai" slots of a plan at `keep`, keeping the EARLIEST slots (the order
 * the generator processes them in). Returns both halves; the caller decides what the
 * demoted slots become — the caller may omit them to reduce AI density or use
 * an explicit fallback for non-entitlement failures.
 *
 * `keep = null` means "no ceiling" — nothing is demoted. Two ceilings use this:
 *   1. the AI-image count the client disclosed in its Render Receipt (`maxAiImages`),
 *   2. how many slots the user's credit balance can actually fund.
 */
export function clampAutoMixAiSlots(
  slots: Iterable<number>,
  keep: number | null,
): { kept: number[]; demoted: number[] } {
  const ordered = [...slots].sort((a, b) => a - b);
  if (keep === null || !Number.isFinite(keep)) return { kept: ordered, demoted: [] };
  const limit = Math.max(0, Math.floor(keep));
  return { kept: ordered.slice(0, limit), demoted: ordered.slice(limit) };
}

/** Keep a reduced set of NEW AI slots distributed across the timeline. This is
 * used after reusable assets have been removed from the paid-work set, so the
 * remaining allowance/receipt budget produces lower density instead of a
 * front-loaded cluster or hidden Stock substitutions. */
export function distributeAutoMixAiSlots(
  slots: Iterable<number>,
  keep: number,
): { kept: number[]; demoted: number[] } {
  const ordered = [...slots].sort((left, right) => left - right);
  const keptPositions = new Set(pickEvenIndices(ordered.length, Math.max(0, keep)));
  return {
    kept: ordered.filter((_, index) => keptPositions.has(index)),
    demoted: ordered.filter((_, index) => !keptPositions.has(index)),
  };
}

const AI_AFFINITY_RE =
  /(?:ไทย|กรุงเทพ|บาท|ตลาดนัด|ส้มตำ|กะเพรา|วัด|ซอย|วินมอเตอร์ไซค์|แม่ค้า|คอนโด|รถไฟฟ้า|เหมือน|เปรียบเหมือน|ความลับ|เบื้องหลัง|กับดัก|จิตวิทยา|ความรู้สึก|ฝัน|จินตนาการ|สมอง|อัลกอริทึม|ระบบอัตโนมัติ|อนาคต|metaphor|surreal|thai|bangkok)/iu;
const VIDEO_AFFINITY_RE =
  /(?:เดิน|วิ่ง|พิมพ์|ขับ|เท|ชง|ถ่าย|เปิด|กด|เลื่อน|พูดคุย|ประชุม|ออกกำลังกาย|ทำอาหาร|typing|walking|running|pouring|cooking|driving|working|scrolling)/iu;

const MOTION_SALIENT_STAT_RE =
  /(?:[+$฿€¥]\s*[\d\u0E50-\u0E59][\d\u0E50-\u0E59,]*(?:\.[\d\u0E50-\u0E59]+)?|[\d\u0E50-\u0E59][\d\u0E50-\u0E59,]*(?:\.[\d\u0E50-\u0E59]+)?\s*(?:%|เปอร์เซ็นต์|percent\b|เท่าตัว|เท่า|x\b|บาท|ดอลลาร์|ล้าน|แสน|หมื่น|พัน|dB\b|LUFS\b))/iu;
const MOTION_SALIENT_DURATION_SCALE_RE =
  /(?:(?:ภายใน|แค่|เพียง|ใช้เวลา|ไม่ถึง|ไม่เกิน|ลดเหลือ|จบใน|เสร็จใน|เห็นผลใน|ทำได้ใน|ตลอด|นาน|ทุกๆ?|วันละ|เดือนละ|ปีละ|ชั่วโมงละ|กว่า)\s*[\d\u0E50-\u0E59][\d\u0E50-\u0E59,]*(?:\.[\d\u0E50-\u0E59]+)?\s*(?:วิ|วินาที|นาที|ชั่วโมง|ชม\.?|วัน|สัปดาห์|อาทิตย์|เดือน|ปี)|[\d\u0E50-\u0E59][\d\u0E50-\u0E59,]*(?:\.[\d\u0E50-\u0E59]+)?\s*(?:วินาที|นาที|ชั่วโมง|ชม\.?|สัปดาห์|อาทิตย์|เดือน|ปี)|(?:[2-9\u0E52-\u0E59]|[1-9\u0E51-\u0E59][\d\u0E50-\u0E59,]+)\s*วัน|(?:[1-9\u0E51-\u0E59][\d\u0E50-\u0E59,]+(?:\.[\d\u0E50-\u0E59]+)?|[\d\u0E50-\u0E59][\d\u0E50-\u0E59,]*(?:\.[\d\u0E50-\u0E59]+)?\s*(?:ร้อย|พัน|หมื่น|แสน|ล้าน))\s*คน|[\d\u0E50-\u0E59][\d\u0E50-\u0E59,]*(?:\.[\d\u0E50-\u0E59]+)?\s*(?:[KMkm]\b|วิว|ยอดวิว|ฟอล|ผู้ติดตาม|ไลก์|แชร์|คลิก|ออเดอร์|ชิ้น|เล่ม|กล่อง|ขวด|คะแนน|แต้ม|ดาว)|(?<!\d\/)(?:100|[1-9]\d?(?:\.\d)?)\s*\/\s*(?:100|10|5)(?!\s*\/\s*\d))/iu;
const MOTION_SALIENT_LIST_RE =
  /(?:[\d\u0E50-\u0E59]+\s*(?:ข้อผิดพลาด|ขั้นตอน|เทคนิค|สเต็ป|อันดับ|สิ่งที่|สิ่ง|อย่างที่|อย่าง|เคล็ดลับ|ข้อ|วิธี|กฎ|สูตร|เหตุผล|สาเหตุ|สัญญาณ|ความลับ|ทริค|ทริก)|(?:ข้อที่|ขั้นที่|ขั้นตอนที่|สเต็ปที่|อันดับที่|step)\s*[\d\u0E50-\u0E59]+|(?:สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)\s*(?:ขั้นตอน|ข้อสรุป|เทคนิค|สเต็ป|สิ่ง|อย่าง|เคล็ดลับ|ข้อผิดพลาด|กฎ|สูตร|เหตุผล|สัญญาณ)|เช็กลิสต์|\bchecklist\b)/iu;
const MOTION_SALIENT_CONTRAST_RE =
  /(?:\bvs\.?\b|เทียบกับ|เปรียบเทียบ.*(?:กับ|และ)|เปลี่ยนจาก\s+\S+.*(?:เป็น|เหลือ)|ก่อนหน้านี้.*(?:ตอนนี้|ปัจจุบัน|เดี๋ยวนี้)|(?:เมื่อก่อน|แต่ก่อน).*(?:ตอนนี้|เดี๋ยวนี้|วันนี้)|จาก\s*\S+.*(?:กลายเป็น|เปลี่ยนเป็น|พุ่งเป็น|เหลือแค่)|ต่างจาก.*(?:ตรงที่|ยังไง|อย่างไร)|แทนที่จะ\s+\S+.*(?:ลอง|ควร|ให้|เปลี่ยนมา))/iu;
const MOTION_SALIENT_TAKEAWAY_RE =
  /(?:ความจริงคือ|ความจริงแล้ว|ความจริงที่(?:หลายคน|คนส่วนใหญ่)?ไม่รู้|ข้อผิดพลาดที่(?:เจอบ่อย|คนส่วนใหญ่|หลายคน|มักเจอ)|กฎเหล็ก|กฎทอง|สูตรลับ|สูตรสำเร็จ|คีย์สำคัญ|หัวใจสำคัญ|จุดเปลี่ยนสำคัญ|คนส่วนใหญ่(?:เข้าใจผิด|มักพลาด|ไม่รู้ว่า)|ความเข้าใจผิด|เรื่องเข้าใจผิด|มายาคติ)/iu;

const NON_METRIC_DATE_CLOCK_STRIP_RE =
  /(?:(?:พ\.ศ\.|ค\.ศ\.|ปี)\s*[\d\u0E50-\u0E59]{4}|วันที่\s*[\d\u0E50-\u0E59]{1,2}(?:\s*(?:ม\.ค\.|ก\.พ\.|มี\.ค\.|เม\.ย\.|พ\.ค\.|มิ\.ย\.|ก\.ค\.|ส\.ค\.|ก\.ย\.|ต\.ค\.|พ\.ย\.|ธ\.ค\.|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม))?|[\d\u0E50-\u0E59]{1,2}\s*(?:ม\.ค\.|ก\.พ\.|มี\.ค\.|เม\.ย\.|พ\.ค\.|มิ\.ย\.|ก\.ค\.|ส\.ค\.|ก\.ย\.|ต\.ค\.|พ\.ย\.|ธ\.ค\.|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม)|(?:ตอน|เวลา|บ่าย|ตี)\s*[\d\u0E50-\u0E59]{1,2}(?:[:.][\d\u0E50-\u0E59]{2})?\s*(?:โมง(?:เช้า|เย็น)?|ทุ่ม|น\.)?|[\d\u0E50-\u0E59]{1,2}\s*(?:โมง(?:เช้า|เย็น)?|ทุ่ม|น\.)|[\d\u0E50-\u0E59]{1,2}[:.][\d\u0E50-\u0E59]{2}\s*(?:น\.|am\b|pm\b))/giu;

const DEFAULT_HEADLINE_HOOK_AVOID_MS = 2_000;

export function isAutoMixMotionDefaultsEnabled(
  env: Record<string, string | undefined> | undefined =
    typeof process !== "undefined" ? process.env : undefined,
): boolean {
  return env?.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS !== "0"
    && env?.SMART_VIRAL_MOTION_BEATS !== "0";
}

export type AutoMixMotionEligibilityInput = {
  /** Raw broll/stock source (`"auto-mix"`, `"automix"`, `"stock"`, `"both"`, `"external"`, `"none"`, `"kie-image"`, etc.). */
  stockSource?: string | null;
  /** Explicit `brollSource` when known (`"external"` / `"none"` always disables). */
  brollSource?: string | null;
  /** Explicit user/caller override (`false` always opts out; `true` opts in on eligible AutoMix). */
  allowMotionBeats?: boolean | null;
  /** Explicit full-clip motion theme already active (`motionThemeId` owns every window). */
  hasExplicitMotionTheme?: boolean;
  /** True for user-uploaded-only / presenter-only clips with no AutoMix B-roll (e.g. `storyBgVideos` or `brollDisabled`). */
  userUploadedOnly?: boolean;
  /** Override for Smart Viral Defaults env flag (`NEXT_PUBLIC_SMART_VIRAL_DEFAULTS !== "0"`). */
  smartDefaultsEnabled?: boolean;
};

/**
 * HERO-152: Single source of truth for whether AutoMix should enable zero-credit
 * `MotionBrollScene` beats on salient Thai creator windows.
 *
 * - Default ON for eligible AutoMix (`stockSource="auto-mix"` / `brollSource="automix"`)
 *   when Smart Viral Defaults are enabled (`NEXT_PUBLIC_SMART_VIRAL_DEFAULTS !== "0"` and
 *   `SMART_VIRAL_MOTION_BEATS !== "0"`).
 * - Always respects explicit opt-out (`allowMotionBeats: false`).
 * - Never forces Motion B-Roll on `brollSource="external"`, `stockSource="none"`,
 *   user-uploaded-only clips, non-AutoMix sources, or clips with an explicit `motionThemeId`.
 */
export function shouldEnableAutoMixMotionBeats(
  input: AutoMixMotionEligibilityInput,
): boolean {
  if (input.allowMotionBeats === false) return false;
  if (input.brollSource === "external" || input.brollSource === "none") return false;
  if (input.stockSource === "external" || input.stockSource === "none") return false;
  if (input.userUploadedOnly) return false;
  if (input.hasExplicitMotionTheme) return false;
  const isAutoMix =
    input.stockSource === "auto-mix"
    || input.stockSource === "automix"
    || input.brollSource === "automix";
  if (!isAutoMix) return false;
  if (input.allowMotionBeats === true) return true;
  return input.smartDefaultsEnabled ?? isAutoMixMotionDefaultsEnabled();
}

export type MotionBeatCaptionInput = {
  text: string;
  startMs?: number;
  endMs?: number;
};

export type PlanAutoMixMotionBeatOptions = {
  /** Max zero-credit Motion B-Roll beats to pick (default 2, clamped >= 0). */
  maxMotionBeats?: number;
  /**
   * End timestamp (ms) of an active opening `HeadlineHook` window. Any beat whose
   * `startMs < headlineHookEndMs` (or index 0 when `startMs` is omitted and
   * `headlineHookEndMs > 0` or `avoidOpeningHook === true`) is excluded so
   * `MotionBrollScene` never collides visually with `HeadlineHook`.
   */
  headlineHookEndMs?: number;
  /**
   * When true, excludes the opening HeadlineHook window (`headlineHookEndMs ?? 2000ms`,
   * or index 0 when `startMs` is omitted) from Motion B-Roll selection.
   */
  avoidOpeningHook?: boolean;
  /** Minimum timestamp spacing (ms) between picked motion beats when `startMs`/`endMs` are present. */
  minGapMs?: number;
  /** Optional indices that must not be upgraded to `"motion"` (e.g. reserved paid `"ai"` slots). */
  excludedIndices?: ReadonlySet<number>;
};

export type SemanticAutoMixOptions = {
  /** Enable zero-credit Motion B-Roll upgrades on up to `maxMotionBeats` salient windows. */
  allowMotionBeats?: boolean;
  /** Max motion beats when `allowMotionBeats: true` (default 2). */
  maxMotionBeats?: number;
  /** Optional per-slot start timestamps (ms) aligned with `sceneTexts` for HeadlineHook / gap checks. */
  windowStartsMs?: readonly number[];
  /** Optional per-slot end timestamps (ms) aligned with `sceneTexts`. */
  windowEndsMs?: readonly number[];
  /** End timestamp (ms) of an active opening `HeadlineHook` window so Motion B-Roll never overlaps it. */
  headlineHookEndMs?: number;
  /** Exclude opening 0–2s (or slot 0 when timestamps omitted) when HeadlineHook is enabled. */
  avoidOpeningHook?: boolean;
  /** Minimum timestamp spacing (ms) between motion beats when window timestamps are provided. */
  minGapMs?: number;
};

function stripNonMetricDatesAndClockTimes(text: string): string {
  return text.replace(NON_METRIC_DATE_CLOCK_STRIP_RE, " ").replace(/\s+/gu, " ").trim();
}

function scoreMotionBeatSalience(rawText: string, index: number, total: number): number {
  const text = (rawText ?? "").replace(/\s+/gu, " ").trim();
  if (!text) return 0;

  const metricText = stripNonMetricDatesAndClockTimes(text);

  let score = 0;
  if (MOTION_SALIENT_STAT_RE.test(metricText)) score += 4;
  if (MOTION_SALIENT_DURATION_SCALE_RE.test(metricText)) score += 3.5;
  if (MOTION_SALIENT_LIST_RE.test(text)) score += 3;
  if (MOTION_SALIENT_CONTRAST_RE.test(text)) score += 2.5;
  if (MOTION_SALIENT_TAKEAWAY_RE.test(text)) score += 2.5;
  if (score === 0) return 0;

  // Prefer interior beats over opening/closing frame when salience ties, while still
  // allowing index 0 when it is the clip's genuine high-salience stat/checklist beat
  // and HeadlineHook avoidance is not active.
  if (total >= 3 && index > 0 && index < total - 1) {
    score += 0.5;
  } else if (total >= 2 && index > 0) {
    score += 0.25;
  }
  return score;
}

/**
 * HERO-142 / HERO-152: Identifies up to `1–2` high-salience numeric/percentage/currency/
 * duration/scale/checklist/contrast/takeaway caption windows suitable for zero-credit
 * `MotionBrollScene` cards without over-triggering on plain narrative sentences or
 * colliding with the opening `HeadlineHook` window. Returns selected window indices
 * in ascending timeline order.
 */
export function planAutoMixMotionBeatIndices(
  captions: ReadonlyArray<MotionBeatCaptionInput>,
  options?: PlanAutoMixMotionBeatOptions,
): number[] {
  if (!Array.isArray(captions) || captions.length === 0) return [];
  const rawMax = options?.maxMotionBeats;
  const maxBeats =
    rawMax === undefined
      ? 2
      : Number.isFinite(rawMax)
        ? Math.max(0, Math.floor(rawMax))
        : 2;
  if (maxBeats === 0) return [];

  const explicitHookEndMs =
    typeof options?.headlineHookEndMs === "number"
    && Number.isFinite(options.headlineHookEndMs)
    && options.headlineHookEndMs > 0
      ? options.headlineHookEndMs
      : 0;
  const effectiveHookEndMs = explicitHookEndMs > 0
    ? explicitHookEndMs
    : options?.avoidOpeningHook
      ? DEFAULT_HEADLINE_HOOK_AVOID_MS
      : 0;
  const minGapMs =
    typeof options?.minGapMs === "number" && Number.isFinite(options.minGapMs) && options.minGapMs > 0
      ? options.minGapMs
      : 0;
  const excluded = options?.excludedIndices;

  const candidates = captions
    .map((cap, idx) => {
      if (excluded?.has(idx)) return { idx, score: 0, startMs: undefined, endMs: undefined };
      const startMs = typeof cap?.startMs === "number" && Number.isFinite(cap.startMs) ? cap.startMs : undefined;
      const endMs = typeof cap?.endMs === "number" && Number.isFinite(cap.endMs) ? cap.endMs : undefined;
      if (effectiveHookEndMs > 0) {
        if (startMs !== undefined) {
          if (startMs < effectiveHookEndMs) {
            return { idx, score: 0, startMs, endMs };
          }
        } else if (idx === 0) {
          return { idx, score: 0, startMs, endMs };
        }
      }
      return {
        idx,
        score: scoreMotionBeatSalience(cap?.text ?? "", idx, captions.length),
        startMs,
        endMs,
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx);

  if (candidates.length === 0) return [];

  const picked: Array<{ idx: number; startMs?: number; endMs?: number }> = [];
  for (const candidate of candidates) {
    if (picked.length >= maxBeats) break;
    // Keep motion cards visually spaced (never back-to-back motion windows).
    if (picked.some((existing) => Math.abs(existing.idx - candidate.idx) <= 1)) {
      continue;
    }
    if (
      minGapMs > 0
      && candidate.startMs !== undefined
      && picked.some((existing) => {
        if (existing.startMs === undefined) return false;
        const earlier = existing.startMs <= candidate.startMs! ? existing : candidate;
        const later = existing.startMs <= candidate.startMs! ? candidate : existing;
        const earlierRefEnd = earlier.endMs ?? earlier.startMs!;
        return later.startMs! - earlierRefEnd < minGapMs;
      })
    ) {
      continue;
    }
    picked.push(candidate);
  }

  return picked.map((p) => p.idx).sort((a, b) => a - b);
}

/**
 * Semantically route AutoMix slots across `sceneTexts` while preserving the EXACT
 * per-source budget (`video`, `photo`, `ai` counts) and `slot[0] !== "ai"` hook invariant
 * from `planAutoMixSources`. Culturally specific Thai / metaphorical / abstract beats
 * receive the paid `"ai"` budget instead of landing on generic stock, while concrete
 * physical motion beats prefer `"video"`.
 *
 * When `options.allowMotionBeats === true`, upgrades up to 1–2 high-salience
 * stat/duration/scale/checklist/contrast/takeaway free slots to `"motion"`
 * (`AutoMixExtendedSource`), while preserving paid `"ai"` slots and avoiding
 * overlap with the opening `HeadlineHook` window.
 */
export function planSemanticAutoMixSources(
  n: number,
  weights: AutoMixWeights,
  sceneTexts?: readonly string[],
  options?: Omit<SemanticAutoMixOptions, "allowMotionBeats"> & { allowMotionBeats?: false },
): AutoMixSource[];
export function planSemanticAutoMixSources(
  n: number,
  weights: AutoMixWeights,
  sceneTexts: readonly string[] | undefined,
  options: Omit<SemanticAutoMixOptions, "allowMotionBeats"> & { allowMotionBeats: true },
): AutoMixExtendedSource[];
export function planSemanticAutoMixSources(
  n: number,
  weights: AutoMixWeights,
  sceneTexts?: readonly string[],
  options?: SemanticAutoMixOptions,
): AutoMixExtendedSource[];
export function planSemanticAutoMixSources(
  n: number,
  weights: AutoMixWeights,
  sceneTexts?: readonly string[],
  options?: SemanticAutoMixOptions,
): AutoMixExtendedSource[] {
  const base = planAutoMixSources(n, weights);
  if (!sceneTexts || sceneTexts.length === 0 || base.length === 0) return base;

  const applyMotionOverlay = (plan: AutoMixSource[]): AutoMixExtendedSource[] => {
    if (!options?.allowMotionBeats) return plan;
    const hasFreeSlots = plan.some((s) => s !== "ai");
    // Never cannibalize paid AI slots when all slots are intentionally paid AI (0:0:1).
    if (!hasFreeSlots) return plan;
    const motionCap = Math.min(
      options.maxMotionBeats ?? 2,
      Math.max(1, Math.floor(plan.length / 2)),
    );
    const aiIndices = new Set<number>();
    plan.forEach((src, idx) => {
      if (src === "ai") aiIndices.add(idx);
    });
    const motionIndices = planAutoMixMotionBeatIndices(
      Array.from({ length: plan.length }, (_, idx) => ({
        text: sceneTexts[idx] ?? "",
        ...(typeof options.windowStartsMs?.[idx] === "number" && Number.isFinite(options.windowStartsMs[idx])
          ? { startMs: options.windowStartsMs[idx] }
          : {}),
        ...(typeof options.windowEndsMs?.[idx] === "number" && Number.isFinite(options.windowEndsMs[idx])
          ? { endMs: options.windowEndsMs[idx] }
          : {}),
      })),
      {
        maxMotionBeats: motionCap,
        headlineHookEndMs: options.headlineHookEndMs,
        avoidOpeningHook: options.avoidOpeningHook,
        minGapMs: options.minGapMs,
        excludedIndices: aiIndices,
      },
    );
    if (motionIndices.length === 0) return plan;
    const next: AutoMixExtendedSource[] = [...plan];
    for (const idx of motionIndices) {
      if (next[idx] === "ai") continue;
      next[idx] = "motion";
    }
    return next;
  };

  if (base.length <= 1) return applyMotionOverlay(base);

  const aiCount = base.filter((s) => s === "ai").length;
  const photoCount = base.filter((s) => s === "photo").length;
  const videoCount = base.filter((s) => s === "video").length;
  const distinctTypes = Number(aiCount > 0) + Number(photoCount > 0) + Number(videoCount > 0);
  if (distinctTypes <= 1) return applyMotionOverlay(base);

  const scores = base.map((_, idx) => {
    const text = (sceneTexts[idx] ?? "").trim();
    const aiMatch = AI_AFFINITY_RE.test(text) ? 2 : 0;
    const vidMatch = VIDEO_AFFINITY_RE.test(text) ? 2 : 0;
    return { idx, aiScore: aiMatch - vidMatch * 0.5, vidScore: vidMatch - aiMatch * 0.5 };
  });

  const hasSemanticSignal = scores.some((s) => s.aiScore !== 0 || s.vidScore !== 0);
  if (!hasSemanticSignal) return applyMotionOverlay(base);

  const keepFirstNonAi = base[0] !== "ai" && aiCount < base.length;
  const assigned = new Array<AutoMixSource | null>(base.length).fill(null);

  // 1. Place `aiCount` slots on highest AI-affinity indices (avoiding slot 0 when base[0] !== "ai"
  //    and preferring non-adjacent indices first so AI beats stay evenly paced).
  if (aiCount > 0) {
    const aiCandidates = scores
      .filter((s) => !(keepFirstNonAi && s.idx === 0))
      .sort((a, b) => {
        if (b.aiScore !== a.aiScore) return b.aiScore - a.aiScore;
        const aWasAi = base[a.idx] === "ai" ? 1 : 0;
        const bWasAi = base[b.idx] === "ai" ? 1 : 0;
        return bWasAi - aWasAi || a.idx - b.idx;
      });
    let placedAi = 0;
    for (const c of aiCandidates) {
      if (placedAi >= aiCount) break;
      const prevAi = c.idx > 0 && assigned[c.idx - 1] === "ai";
      const nextAi = c.idx + 1 < assigned.length && assigned[c.idx + 1] === "ai";
      if (prevAi || nextAi) continue;
      assigned[c.idx] = "ai";
      placedAi++;
    }
    for (const c of aiCandidates) {
      if (placedAi >= aiCount) break;
      if (assigned[c.idx] !== null) continue;
      assigned[c.idx] = "ai";
      placedAi++;
    }
  }

  // 2. Place `videoCount` slots on highest video-affinity remaining indices.
  if (videoCount > 0) {
    const vidCandidates = scores
      .filter((s) => assigned[s.idx] === null)
      .sort((a, b) => {
        if (b.vidScore !== a.vidScore) return b.vidScore - a.vidScore;
        const aWasVid = base[a.idx] === "video" ? 1 : 0;
        const bWasVid = base[b.idx] === "video" ? 1 : 0;
        return bWasVid - aWasVid || a.idx - b.idx;
      });
    for (let i = 0; i < videoCount && i < vidCandidates.length; i++) {
      assigned[vidCandidates[i]!.idx] = "video";
    }
  }

  // 3. Fill remaining `photoCount` slots.
  const semanticPlan = assigned.map((val, idx) => val ?? (photoCount > 0 ? "photo" : base[idx]!));
  return applyMotionOverlay(semanticPlan);
}

/**
 * Pick `n` evenly-spaced indices from [0, total) (ascending, unique). Used to choose
 * which captions become active b-roll pieces when the cadence cap wants fewer pieces
 * than there are captions — spreads the chosen captions across the whole script.
 * When n >= total, returns every index.
 */
export function pickEvenIndices(total: number, n: number): number[] {
  const t = Math.max(0, Math.floor(total));
  const k = Math.max(0, Math.min(Math.floor(n), t));
  if (k === 0) return [];
  if (k === t) return Array.from({ length: t }, (_, i) => i);
  const out: number[] = [];
  for (let i = 0; i < k; i++) out.push(Math.floor(((i + 0.5) * t) / k));
  return out;
}
