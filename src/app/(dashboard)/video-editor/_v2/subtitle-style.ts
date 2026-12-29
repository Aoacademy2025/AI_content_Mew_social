import { MIN_CAPTION_CARD_MS } from "@/lib/caption-card-editing";
import { matchCaptionTimedWords, normalizeCaptionLexicalText, type CaptionTimedWordInput } from "@/lib/caption-timed-words";
import {
  subtitleCardText,
  sanitizeSubtitleDisplayText,
  queuePopupTimings,
  smoothFlashPopupTimings,
} from "@/lib/subtitle-text-sanitization";
import { groupTimedCaptionWords } from "@/lib/word-caption-groups";
import { captionPointNumbers } from "@/lib/numbered-points";
import { CURRENT_LOOK, isFirstLookText, lookField, withLookText, type Look } from "@/lib/look";
import { cardCutBoundaries, enforceCardLineBudget, tokenizeWords } from "@/lib/tts-timing";
/**
 * v2 subtitle styling (จอ 4b) — ใช้ preset/effect/font ชุดเดียวกับ v1 (import จาก
 * _components/constants — ห้าม hardcode ซ้ำ) + โปรไฟล์ด่วน 4 แบบตามดีไซน์
 * + ตัวประกอบ burn config ที่ mirror payload ของ v1 ทุก key
 */

import type { VideoJobPreviewData } from "@/lib/mcp/video-job";
import {
  normalizeLogoOverlayConfig,
  type LogoOverlayConfig,
} from "@/lib/logo-overlay";
import type { SubPreset, SubTextEffect } from "../_components/types";
import type {
  SubtitleCardLen,
  SubtitleStylePresetConfig,
} from "@/lib/editor-style-preset-contract";
import {
  resolveSubtitleFontWeight,
  type SubtitleFontWeight,
} from "@/lib/subtitle-font-weight";
import { PRESETS_DATA, EFFECTS_DATA, FONTS_LIST } from "../_components/constants";
import {
  DEFAULT_EDITOR_LAYER_VISIBILITY,
  normalizeEditorLayerVisibility,
  type EditorLayerVisibility,
} from "@/lib/editor-layer-visibility";
import {
  normalizeHeadlineHook,
  titleInLook,
  type HeadlineHookConfig,
} from "@/lib/headline-hook";
import { clampTailHoldMs } from "@/lib/tail-hold";
import { effectiveSfxMode, type SfxMode } from "@/lib/transition-sfx";

export { PRESETS_DATA, EFFECTS_DATA, FONTS_LIST };

/** Older projects and style packs store a bare family; the picker uses a CSS stack. */
export function subtitleFontOption(value: string): string {
  return FONTS_LIST.find((font) => font.value === value || font.value.split("'")[1] === value)?.value ?? value;
}

/** โปรไฟล์ด่วน 4 แบบตามดีไซน์ 4b — ทางลัดไปยัง preset+effect จริง
 *  (เด้งไวรัล vs เงาเข้ม ต้องต่างกันทั้ง preset และ effect — QA 07-03) */
export const V2_QUICK_STYLES: { key: string; label: string; desc: string; preset: SubPreset; effect: SubTextEffect }[] = [
  { key: "viral", label: "เด้งไวรัล", desc: "ขอบดำ + เด้งเข้า", preset: "stroke", effect: "bounce" },
  { key: "shadow", label: "เงาเข้ม", desc: "Shadow นุ่ม อ่านง่าย", preset: "shadow", effect: "fade" },
  { key: "outline", label: "ขอบหนา", desc: "Outline คมชัด", preset: "sharp-outline", effect: "quick" },
  { key: "clean", label: "มินิมอล", desc: "กล่องเรียบ Clean", preset: "box-rounded", effect: "fade" },
];

// กฎล็อกเดียวกับ v1 (RightSettingsPanel.tsx:197/262-263 — คัดลอกไว้พร้อม pointer;
// ถ้าแก้ที่โน่นต้องแก้ที่นี่ด้วย)
export const LOCKED_EFFECT_PRESETS: SubPreset[] = ["classic-yellow", "hormozi", "beast", "neon-green", "neon-red", "neon-blue", "pastel", "retro", "box-white", "box-yellow", "news"];
export const LOCKED_COLOR_PRESETS: string[] = ["classic-yellow", "hormozi", "beast", "neon-green", "neon-red", "neon-blue", "pastel", "retro", "box-white", "box-yellow", "news"];
export const LOCKED_ACCENT_PRESETS: string[] = ["neon-green", "neon-red", "neon-blue", "pastel", "classic-yellow", "hormozi", "beast", "box-white", "box-yellow", "retro", "news", "karaoke-box"];

export const EDITABLE_EFFECT_PRESETS_DATA = PRESETS_DATA.filter((p) => !LOCKED_EFFECT_PRESETS.includes(p.value));
export const BUILT_IN_EFFECT_PRESETS_DATA = PRESETS_DATA.filter((p) => LOCKED_EFFECT_PRESETS.includes(p.value));

export const V2_TEXT_COLORS = ["#FFFFFF", "#FFE500", "#38BDF8", "#F472B6", "#000000"] as const;
export const V2_ACCENT_COLORS = ["#FFE500", "#F87171", "#34D399", "#38BDF8"] as const;

export interface V2SubConfig {
  preset: SubPreset;
  effect: SubTextEffect;
  fontFamily: string;
  bold: boolean;
  /** Explicit 400/600/900. Optional only for drafts saved before medium weight existed. */
  fontWeight?: SubtitleFontWeight;
  /** px บนเฟรม 1080×1920 (เท่ากับ subFontSize ของ v1: 30–160) */
  fontSize: number;
  textColor: string;
  accentColor: string;
  shadow: boolean;
  outline: boolean;
  outlineSize: number;
  /** % จากขอบบน (10–95) */
  verticalPos: number;
  /** EP5 #2: Auto-highlight 1–2 key words/numbers per caption card with accentColor */
  highlightKeywords?: boolean;
  /** Number the captions of a list the script announces ("สามจุด"). Set by list and how-to styles. */
  numberPoints?: boolean;
  /** EP5 #6: Animated Infographics / Stat Cards on scenes with salient numbers/stats */
  statCards?: boolean;
  /** Set when the design is made or restyled. Without it the captions keep their former drawing. */
  look?: Look;
  /** EP5 #3: Subtle transition sound effects ("none" | "subtle") */
  sfxMode?: SfxMode;
}

export const DEFAULT_V2_SUB: V2SubConfig = {
  preset: "stroke",
  effect: "pop",
  fontFamily: "Kanit",
  bold: true,
  fontWeight: 900,
  fontSize: 80,
  textColor: "#FFFFFF",
  accentColor: "#FFE500",
  shadow: true,
  outline: false,
  outlineSize: 2,
  verticalPos: 82,
  highlightKeywords: false,
  statCards: false,
};

/**
 * The look after a change. Whoever chooses a preset, also the one that is already there, gets it
 * as it is drawn today. Everything else, an effect included, keeps the drawing the captions have.
 * A patch that names a look brings its own.
 */
export function subtitleLookAfter(current: V2SubConfig, patch: Partial<V2SubConfig>): { look?: Look } {
  if ("look" in patch) return lookField(patch.look);
  return lookField(patch.preset ? CURRENT_LOOK : current.look);
}

export function restyleSubtitles(current: V2SubConfig, patch: Partial<V2SubConfig>): V2SubConfig {
  const next = { ...current, ...patch };
  delete next.look;
  return { ...next, ...subtitleLookAfter(current, patch) };
}

export function isSmartViralDefaultsEnabled(
  envValue: string | undefined = typeof process !== "undefined" && process.env
    ? process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS
    : undefined,
): boolean {
  return envValue !== "0";
}

/** Styles that showed stat cards by default before `look`; their older clips still do. */
const FIRST_LOOK_STAT_CARD_PACKS: ReadonlySet<string> = new Set(["thai-history", "life-drama", "true-crime"]);

export type ResolveSmartDefaultV2SubInput = {
  /** Saved Post-Phase subtitle config (`pendingDraft.subtitleConfig` / `editSnapshot.subtitleConfig`). Always wins verbatim. */
  savedSubtitleConfig?: V2SubConfig | null;
  /** Brand Profile or Step 1 Style Pack subtitle preset (`initialSubtitleConfig`). */
  brandSubtitleConfig?: SubtitleStylePresetConfig;
  /** Active Style Pack recipe when selected on the project/job (`thai-history`, `health-simple`, `shop-review`, etc.). */
  activeStylePack?: {
    id?: string;
    highlightKeywords: boolean;
    statCards: boolean;
    sfxMode: SfxMode;
  } | null;
  /** Base preview render config's `sfxMode` (if explicitly `"subtle"` or `"none"`). */
  previewSfxMode?: unknown;
  /** Override for `NEXT_PUBLIC_SMART_VIRAL_DEFAULTS !== "0"` (defaults to env). */
  enabledByEnv?: boolean;
  /** The clip was made before designs carried `look`: its default captions keep that drawing.
   *  A style chosen for the project since then brings its own. */
  firstLook?: boolean;
};

/**
 * HERO-142: Enables Smart Viral Polish defaults (`highlightKeywords: true`, `statCards: true`,
 * `sfxMode: "subtle"`) on fresh Editor v2 Post-Phase sessions when `NEXT_PUBLIC_SMART_VIRAL_DEFAULTS !== "0"`,
 * while keeping `DEFAULT_V2_SUB` frozen for backward-compatible MCP/draft contracts and ensuring
 * saved edits, Brand presets, calm Style Packs (`sfxMode: "none"`), and user overrides always win.
 */
export function resolveSmartDefaultV2Sub(
  input: ResolveSmartDefaultV2SubInput = {},
): V2SubConfig {
  const smartEnabled = input.enabledByEnv ?? isSmartViralDefaultsEnabled();
  const validPreviewSfx: SfxMode | undefined =
    input.previewSfxMode === "subtle" || input.previewSfxMode === "none"
      ? input.previewSfxMode
      : undefined;

  if (input.savedSubtitleConfig) {
    const saved = input.savedSubtitleConfig;
    if (saved.sfxMode === undefined && validPreviewSfx !== undefined) {
      return { ...saved, sfxMode: validPreviewSfx };
    }
    return { ...saved };
  }

  const brand = input.brandSubtitleConfig;
  let baseCfg: V2SubConfig;
  if (brand) {
    const { cardLen: _cardLen, ...config } = brand;
    const matchedFont =
      FONTS_LIST.find((f) => f.value.toLowerCase() === config.fontFamily.toLowerCase())?.value
      ?? config.fontFamily;
    baseCfg = { ...config, fontFamily: matchedFont };
  } else {
    baseCfg = { ...DEFAULT_V2_SUB, look: CURRENT_LOOK };
  }

  const pack = input.activeStylePack ?? null;
  const fallbackHighlight = smartEnabled ? true : Boolean(DEFAULT_V2_SUB.highlightKeywords);
  const fallbackStatCards = smartEnabled ? true : Boolean(DEFAULT_V2_SUB.statCards);
  const fallbackSfx: SfxMode | undefined = smartEnabled ? "subtle" : DEFAULT_V2_SUB.sfxMode;

  const highlightKeywords = pack
    ? pack.highlightKeywords
    : typeof brand?.highlightKeywords === "boolean"
      ? brand.highlightKeywords
      : fallbackHighlight;

  const statCards = pack
    ? pack.statCards || Boolean(input.firstLook && FIRST_LOOK_STAT_CARD_PACKS.has(pack.id ?? ""))
    : typeof brand?.statCards === "boolean"
      ? brand.statCards
      : fallbackStatCards;

  const explicitBrandSfx: SfxMode | undefined =
    brand?.sfxMode === "subtle" || brand?.sfxMode === "none" ? brand.sfxMode : undefined;

  const sfxMode =
    explicitBrandSfx
    ?? validPreviewSfx
    ?? (pack ? pack.sfxMode : undefined)
    ?? fallbackSfx;

  const { look, ...design } = baseCfg;
  return {
    ...design,
    ...lookField(input.firstLook && !brand ? undefined : look),
    highlightKeywords,
    statCards,
    ...(sfxMode !== undefined ? { sfxMode } : {}),
  };
}

export type V2FontWeight = SubtitleFontWeight;
export const resolveV2FontWeight = resolveSubtitleFontWeight;

export type V2Caption = VideoJobPreviewData["captions"][number];

/** override สี/สีเน้นรายการ์ด (key = index ของการ์ด) */
export type V2CardOverrides = Record<number, { textColor?: string; accentColor?: string }>;

// ── การ์ด: รวม / แยก / จัดกลุ่มความยาว ─────────────────────────────────────

function isThaiCharacter(ch: string): boolean {
  return /[฀-๿]/.test(ch);
}

function joinCaptionText(left: string, right: string): string {
  const trimmedLeft = left.trimEnd();
  const trimmedRight = right.trimStart();
  if (!trimmedLeft) return trimmedRight;
  if (!trimmedRight) return trimmedLeft;
  const joinsThaiWord = isThaiCharacter(trimmedLeft[trimmedLeft.length - 1])
    && isThaiCharacter(trimmedRight[0]);
  return joinsThaiWord ? `${trimmedLeft}${trimmedRight}` : `${trimmedLeft} ${trimmedRight}`;
}

/** รวมการ์ด i เข้ากับใบถัดไป (ข้อความต่อกัน เวลาคลุมทั้งคู่) */
export function mergeCaptionWithNext(caps: V2Caption[], i: number): V2Caption[] {
  if (i < 0 || i >= caps.length - 1) return caps;
  const merged: V2Caption = {
    ...caps[i],
    text: joinCaptionText(caps[i].text, caps[i + 1].text),
    endMs: caps[i + 1].endMs,
  };
  return [...caps.slice(0, i), merged, ...caps.slice(i + 2)];
}

/**
 * แยกการ์ด i เป็น 2 ใบ ณ ขอบคำใกล้กึ่งกลางข้อความ (กันตัดกลางคำทับศัพท์ด้วย
 * loanwordSpans ชุดเดียวกับ pipeline) เวลาแบ่งตามสัดส่วนตัวอักษร
 */
export function splitCaption(caps: V2Caption[], i: number, loanSpans: { start: number; end: number }[]): V2Caption[] {
  const c = caps[i];
  if (!c || c.text.trim().length < 4) return caps;
  const text = c.text;
  const mid = text.length / 2;
  // จุดตัด candidate: ขอบคำจาก Intl.Segmenter ที่ไม่อยู่ในช่วง loanword
  const candidates: number[] = [];
  try {
    const seg = new Intl.Segmenter("th", { granularity: "word" });
    let pos = 0;
    for (const s of seg.segment(text)) {
      pos = s.index;
      if (pos > 0 && pos < text.length && !loanSpans.some((sp) => pos > sp.start && pos < sp.end)) candidates.push(pos);
    }
  } catch { /* Segmenter ไม่มี → ใช้ช่องว่าง */ }
  for (let p = 1; p < text.length; p++) if (text[p] === " ") candidates.push(p);
  if (!candidates.length) return caps;
  const cut = candidates.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));
  const leftText = text.slice(0, cut).trim();
  const rightText = text.slice(cut).trim();
  if (!leftText || !rightText) return caps;
  const cutMs = c.startMs + Math.round(((c.endMs - c.startMs) * cut) / text.length);
  const left: V2Caption = { ...c, text: leftText, endMs: cutMs };
  const right: V2Caption = { ...c, text: rightText, startMs: cutMs };
  return [...caps.slice(0, i), left, right, ...caps.slice(i + 1)];
}

/** A split at a time, or why there is none: not on the card, too short for two, one word only. */
export type CaptionSplit = { captions: V2Caption[]; reason?: undefined } | { captions?: undefined; reason: "off-card" | "short" | "one-word" };

/** Why a card cannot be cut at this time, as far as time says it. */
export const splitTimeReason = (card: Pick<V2Caption, "startMs" | "endMs"> | undefined, timeMs: number): "off-card" | "short" | null =>
  !card || timeMs < card.startMs || timeMs >= card.endMs ? "off-card" : card.endMs - card.startMs < 2 * MIN_CAPTION_CARD_MS ? "short" : null;

const halvesAt = (text: string, place: number) => [text.slice(0, place).trim(), text.slice(place).trim()] as const;
/** Where a card may be cut in two: at a word, with something to read on both sides, never inside a borrowed word. */
export function captionCutPlaces(text: string, loanSpans: readonly { start: number; end: number }[]): number[] {
  const usable = (places: readonly number[]) => places.filter((place) =>
    !loanSpans.some(({ start, end }) => place > start && place < end) && halvesAt(text, place).every((half) => /[\p{L}\p{N}]/u.test(half)));
  // Where the pipeline would end a card, and only without such a place where any word begins.
  const cuts = usable(cardCutBoundaries(text));
  return cuts.length ? cuts : usable(tokenizeWords(text).map(({ startChar }) => startChar));
}

/**
 * Cuts a card where the red line stands: the time at the line, moved so that both halves keep the shortest length, and
 * the text at the start of the word that is said closest to it. When the clip does not know its words, or this card says
 * something else by now, the letters tell the time. Never inside a borrowed word.
 */
export function splitCaptionAt(
  captions: readonly V2Caption[],
  index: number,
  timeMs: number,
  words: readonly CaptionTimedWordInput[] | null | undefined,
  loanSpans: readonly { start: number; end: number }[],
): CaptionSplit {
  const card = captions[index];
  const reason = splitTimeReason(card, timeMs);
  if (reason) return { reason };
  const { text, startMs, endMs } = card;
  const places = captionCutPlaces(text, loanSpans);
  if (!places.length) return { reason: "one-word" };

  // One frame is one millisecond here.
  const said = matchCaptionTimedWords({ captionText: text, startMs, endMs, startFrame: startMs, endFrame: endMs, fps: 1_000, timedWords: words });
  const letters = (value: string) => normalizeCaptionLexicalText(value).length;
  const all = letters(text) || 1;
  const saidAt = (place: number): number => {
    let left = letters(text.slice(0, place));
    if (!said.length) return startMs + ((endMs - startMs) * left) / all;
    for (const { word, startFrame, endFrame } of said) {
      const own = letters(word);
      if (left < own) return startFrame + ((endFrame - startFrame) * left) / own;
      left -= own;
    }
    return endMs;
  };
  const place = places.reduce((best, one) => (Math.abs(saidAt(one) - timeMs) < Math.abs(saidAt(best) - timeMs) ? one : best));
  const [before, after] = halvesAt(text, place);
  const cutMs = Math.max(startMs + MIN_CAPTION_CARD_MS, Math.min(endMs - MIN_CAPTION_CARD_MS, Math.round(timeMs)));
  return {
    captions: [
      ...captions.slice(0, index), { ...card, text: before, endMs: cutMs }, { ...card, text: after, startMs: cutMs }, ...captions.slice(index + 1),
    ],
  };
}

/** ความยาวการ์ดแบบเดียวกับ v1 (page.tsx splitMode): 1 ประโยค หรือซับสั้นแบบ TikTok ≤N คำ */
export type V2CardLen = SubtitleCardLen;

export const V2_CARD_LEN_OPTIONS: { value: V2CardLen; label: string }[] = [
  { value: "sentence", label: "1 ประโยค" },
  { value: "4", label: "≤4 คำ" },
  { value: "3", label: "≤3 คำ" },
  { value: "2", label: "≤2 คำ" },
  { value: "1", label: "1 คำ" },
];

type V2TimedWord = { word: string; startMs: number; endMs: number; startChar: number; endChar: number };

export function tagRegroupedCaptions(cards: V2Caption[]): (V2Caption & { tag: "hook" | "body" | "cta" })[] {
  return cards.map((c, i) => ({ ...c, tag: i === 0 ? "hook" : i === cards.length - 1 ? "cta" : "body" }));
}

/** Before looks were numbered, an upload without word times was cut every `n` segmenter tokens. */
function firstLookWordlessCards(original: V2Caption[], n: number): V2Caption[] {
  const out: V2Caption[] = [];
  for (const cap of original) {
    const ws = segmentWords(cap.text.trim());
    if (!ws.length) continue;
    const dur = cap.endMs - cap.startMs;
    for (let i = 0; i < ws.length; i += n) {
      const chunk = ws.slice(i, i + n);
      const s = cap.startMs + (i / ws.length) * dur;
      const e = cap.startMs + (Math.min(i + n, ws.length) / ws.length) * dur;
      out.push({ text: joinThaiWords(chunk), startMs: Math.round(s), endMs: Math.round(e), tag: "body" });
    }
  }
  return out;
}

function segmentWords(text: string): string[] {
  try {
    const seg = new Intl.Segmenter("th", { granularity: "word" });
    return Array.from(seg.segment(text)).map((s) => s.segment).filter((w) => w.trim().length > 0);
  } catch {
    return text.split(/\s+/).filter(Boolean);
  }
}

/** ต่อคำไทยไม่แทรกช่องว่าง แทรกเฉพาะรอยต่อที่มีละติน/ตัวเลข (เหมือน joinWords ของ v1) */
function joinThaiWords(ws: string[]): string {
  let out = "";
  for (const w of ws) {
    if (!out) { out = w; continue; }
    const noSpace = isThaiCharacter(out[out.length - 1]) && isThaiCharacter(w[0]);
    out += noSpace ? w : ` ${w}`;
  }
  return out;
}

/**
 * จัดกลุ่มการ์ดใหม่ตามความยาว — semantics เดียวกับ v1:
 * - "sentence" → ชุดต้นฉบับจาก pipeline
 * - "1"–"4"  → การ์ด ≤N คำ: มี `words` (word timeline จาก TTS ใน preview payload)
 *   → ตัดด้วย timing เป๊ะ, text slice จาก fullText (สูตรเดียวกับ orchestrator-steps.ts
 *   ใช้ groupTimedCaptionWords ร่วมกับ pipeline เพื่อให้ข้อความและจังหวะตรงกัน);
 *   ไม่มี words (งานเก่า/cutaway) → แบ่งตามสัดส่วนตัวอักษรรายการ์ด (fallback เดียวกับ v1)
 */
export function regroupCaptions(
  original: V2Caption[],
  len: V2CardLen,
  words?: V2TimedWord[] | null,
  fullText?: string | null,
  /** Subtitle size for the one-line Card Line Budget (default 80, same as the pipeline). */
  subtitleSize?: number,
  /** The caption design the cards are for: one without `look` is cut as it was before looks were numbered. */
  design?: { look?: unknown },
): V2Caption[] {
  if (design) return withLookText(design.look, () => regroupCaptions(original, len, words, fullText, subtitleSize));
  if (len === "sentence") return original.map((c) => ({ ...c }));
  const n = parseInt(len, 10);
  const budgetSize =
    typeof subtitleSize === "number" && Number.isFinite(subtitleSize) && subtitleSize > 0
      ? subtitleSize
      : DEFAULT_V2_SUB.fontSize;
  if (words?.length && fullText) {
    const grouped = groupTimedCaptionWords(words, n, fullText, budgetSize).map((card) => ({
      ...card,
      tag: "body" as const,
    }));
    // HERO-187: Mirror orchestrator's final enforceCardLineBudget pass so join exceptions
    // (numericJoin / abbrevJoin / repetition) or oversized single tokens never escape past
    // the 1-line Card Line Budget at the active subtitleSize.
    const budgeted = enforceCardLineBudget(grouped, words, fullText, len, budgetSize);
    // A preview may already use this exact split. Replacing its repaired
    // boundaries with raw word times can move or drop the first highlight.
    const sameCards = !isFirstLookText() && budgeted.length === original.length && budgeted.every((card, i) => {
      const source = original[i];
      return source.text === card.text && Number.isFinite(source.endMs)
        && source.startMs >= (i ? original[i - 1].endMs : 0) && source.endMs > source.startMs;
    });
    return tagRegroupedCaptions(sameCards ? original : budgeted);
  }

  // Older uploads have only card timestamps. Interpolate within each source
  // card, then use the same phrase cuts and original text slices as timed TTS.
  const out: V2Caption[] = [];
  for (const cap of isFirstLookText() ? [] : original) {
    const tokens = tokenizeWords(cap.text);
    if (!tokens.length) continue;
    const dur = cap.endMs - cap.startMs;
    const localWords = tokens.map((token, index) => ({
      ...token,
      startMs: Math.round(cap.startMs + index / tokens.length * dur),
      endMs: Math.round(cap.startMs + (index + 1) / tokens.length * dur),
    }));
    for (const card of groupTimedCaptionWords(localWords, n, cap.text, budgetSize)) {
      out.push({ ...card, tag: "body" });
    }
  }
  if (isFirstLookText()) out.push(...firstLookWordlessCards(original, n));
  // HERO-187: Wordless fallback (upload_transcription / cutaway / legacy clips) must also
  // honor the active Card Line Budget so export never flags card_exceeds_line_budget.
  const fallbackFullText = fullText || out.map((c) => c.text).join(" ");
  return tagRegroupedCaptions(enforceCardLineBudget(out, [], fallbackFullText, len, budgetSize));
}

/**
 * HERO-214: Enforce the active Card Line Budget at export time (after any post-phase
 * `fontSize` slider increases) while preserving per-card `overrides` cleanly across
 * any card that splits into multiple pieces. Cards that already fit `subtitleSize` and
 * `cardLen` are returned untouched without mutating overrides.
 */
export function enforceV2ExportCardLineBudget(
  captions: V2Caption[],
  overrides: V2CardOverrides,
  words: readonly V2TimedWord[] | null | undefined,
  fullText: string | null | undefined,
  cardLen: V2CardLen,
  subtitleSize: number,
  /** The caption design the cards are for, as in `regroupCaptions`. */
  design?: { look?: unknown },
): { captions: V2Caption[]; overrides: V2CardOverrides } {
  if (design) {
    return withLookText(design.look, () =>
      enforceV2ExportCardLineBudget(captions, overrides, words, fullText, cardLen, subtitleSize));
  }
  if (captions.length === 0) return { captions, overrides };
  const budgetSize =
    typeof subtitleSize === "number" && Number.isFinite(subtitleSize) && subtitleSize > 0
      ? subtitleSize
      : DEFAULT_V2_SUB.fontSize;
  const effectiveFullText =
    typeof fullText === "string" && fullText.trim().length > 0
      ? fullText
      : captions.map((c) => c.text).join(" ");
  type IndexedV2Caption = V2Caption & { _srcIdx: number };
  const indexed: IndexedV2Caption[] = captions.map((c, idx) => ({ ...c, _srcIdx: idx }));
  const budgeted = enforceCardLineBudget(
    indexed,
    words ?? [],
    effectiveFullText,
    cardLen,
    budgetSize,
  );
  if (budgeted === indexed) {
    return { captions, overrides };
  }
  const nextCaptions: V2Caption[] = [];
  const nextOverrides: V2CardOverrides = {};
  const hasOverrides = Object.keys(overrides).length > 0;
  for (let i = 0; i < budgeted.length; i++) {
    const { _srcIdx, ...rest } = budgeted[i]!;
    nextCaptions.push(rest);
    if (hasOverrides && overrides[_srcIdx]) {
      nextOverrides[i] = { ...overrides[_srcIdx] };
    }
  }
  return { captions: nextCaptions, overrides: nextOverrides };
}

/** subtitleOverlayConfig — key ครบเท่ากับ burn ของ v1 (page.tsx burnSubtitlesCore) */
export function buildV2BurnConfig(
  baseVideoUrl: string,
  captions: V2Caption[],
  audioDurationMs: number,
  cfg: V2SubConfig,
  fps = 30,
  overrides: V2CardOverrides = {},
  logoOverlay?: LogoOverlayConfig,
  layerVisibility: EditorLayerVisibility = DEFAULT_EDITOR_LAYER_VISIBILITY,
  headlineHook?: HeadlineHookConfig,
  /** EP5 backlog #14: hold the last frame this many ms after the voice ends (0-3000, default 0
   *  = today's behaviour exactly). Added to `durationInFrames` AFTER every caption/popup is
   *  clamped against the ORIGINAL (pre-hold) duration below, so subtitles never show in it. */
  tailHoldMs = 0,
  /** EP5/S2 backlog #3: subtle transition sound effects ("none" | "subtle"). */
  sfxMode?: SfxMode,
  /** Optional word-level timestamps for frame-accurate Karaoke/Highlight sync. */
  words?: readonly V2TimedWord[] | null,
) {
  const lastEnd = captions.length ? captions[captions.length - 1].endMs : audioDurationMs;
  const durMs = Math.max(audioDurationMs, lastEnd, 1000);
  const durationInFrames = Math.max(Math.round((durMs / 1000) * fps), fps);
  const fontWeight = resolveV2FontWeight(cfg);
  const layers = normalizeEditorLayerVisibility(layerVisibility);
  const timedWords = Array.isArray(words) ? words : [];
  const pointNumbers = captionPointNumbers(captions, cfg);
  const visibleCaptions = layers.subtitles
    ? captions
        .map((c, idx) => ({
          c,
          idx,
          shown: subtitleCardText(typeof c.text === "string" ? c.text : "", cfg.fontSize, cfg.look),
        }))
        .filter(({ shown }) => shown.text.length > 0)
    : [];
  const times = queuePopupTimings(visibleCaptions.map(({ c }) => ({
    start: Math.round((c.startMs / 1000) * fps),
    end: Math.round((c.endMs / 1000) * fps),
  })), durationInFrames);
  const rawPopups = visibleCaptions.flatMap(({ c, idx, shown }, visibleIdx) => {
    const time = times[visibleIdx];
    if (!time) return [];
    const { start, end } = time;
    const ov = overrides[idx] ?? {};
    const textColor = ov.textColor ?? cfg.textColor;
    const accentColor = ov.accentColor ?? cfg.accentColor;
    const popup = {
      ...shown,
      start,
      end,
      tag: c.tag ?? "body",
      isHighlight: c.tag === "hook",
      color: cfg.preset === "karaoke-box" || cfg.highlightKeywords
        ? textColor
        : c.tag === "hook"
          ? accentColor
          : textColor,
      accentColor,
      fontWeight,
      topPercent: cfg.verticalPos,
      size: cfg.fontSize,
      stylePreset: cfg.preset,
    };
    const matchedWords = matchCaptionTimedWords({
      captionText: shown.text,
      startMs: c.startMs,
      endMs: c.endMs,
      startFrame: start,
      endFrame: end,
      fps,
      timedWords,
    }).map((w) => ({
      ...w,
      word: sanitizeSubtitleDisplayText(w.word) || w.word,
    }));
    return [{
      ...popup,
      ...(matchedWords.length > 0 ? { words: matchedWords } : {}),
      ...(pointNumbers.has(idx) ? { pointNumber: pointNumbers.get(idx) } : {}),
    }];
  });
  const smoothedPopups = smoothFlashPopupTimings(rawPopups, durationInFrames, fps);
  const keywordPopups = smoothedPopups.map((popup, idx) => {
    const prev = idx > 0 ? smoothedPopups[idx - 1] : undefined;
    const next = idx + 1 < smoothedPopups.length ? smoothedPopups[idx + 1] : undefined;
    const contiguousPrev = prev ? popup.start - prev.end <= 2 : false;
    const contiguousNext = next ? next.start - popup.end <= 2 : false;
    return {
      ...popup,
      ...(contiguousPrev ? { contiguousPrev: true } : {}),
      ...(contiguousNext ? { contiguousNext: true } : {}),
    };
  });
  const normalizedLogo = normalizeLogoOverlayConfig(logoOverlay);
  const tailHoldFrames = Math.round((clampTailHoldMs(tailHoldMs) / 1000) * fps);
  const titleMs = headlineHook?.startMs || headlineHook?.wholeClip ? (durationInFrames + tailHoldFrames) * 1000 / fps : durMs;
  const normalizedHeadlineHook = titleInLook(normalizeHeadlineHook(headlineHook, titleMs, cfg.verticalPos), cfg.look);
  const resolvedSfxMode = effectiveSfxMode(sfxMode ?? cfg.sfxMode);
  return {
    videoUrl: baseVideoUrl,
    keywordPopups,
    durationInFrames: durationInFrames + tailHoldFrames,
    fontFamily: cfg.fontFamily,
    subtitleStylePreset: cfg.preset,
    subtitleTextEffect: cfg.effect,
    subtitleAccentColor: cfg.accentColor,
    subtitleShadow: cfg.shadow,
    subtitleOutline: cfg.outline,
    subtitleOutlineSize: cfg.outlineSize,
    ...lookField(cfg.look),
    ...(cfg.highlightKeywords ? { subtitleHighlightKeywords: true } : {}),
    ...(cfg.statCards ? { subtitleStatCards: true } : {}),
    ...(resolvedSfxMode === "subtle" ? { sfxMode: "subtle" as const } : {}),
    ...(tailHoldFrames > 0 ? { tailHoldFrames } : {}),
    ...(normalizedHeadlineHook?.enabled ? { headlineHook: normalizedHeadlineHook } : {}),
    ...(normalizedLogo?.enabled ? { logoOverlay: normalizedLogo } : {}),
  };
}
