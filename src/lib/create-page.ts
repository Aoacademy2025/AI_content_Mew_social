// create-page.ts: the rules and the words of the Create page (redesign step 3, ADR 0072).
//
// Pure: no React, no network, no database. The page, `create-page.server.ts` and the tests all read them
// here, so the number a person sees is the number that is made and paid.

import type { CreateTile } from "@/app/(dashboard)/video-editor/_v2/create-job-body";
import type { CatalogTile } from "@/lib/create-catalog";
import { estimateScriptPacedDurationSec } from "@/app/(dashboard)/video-editor/_v2/estimate";
import { PRESET_PROVIDERS, PRESET_WEIGHTS } from "@/app/(dashboard)/video-editor/_v2/mix-presets";
import { buildReceipt, type ReceiptModel } from "@/app/(dashboard)/video-editor/_v2/receipt";
import { EDITOR_DEFAULT_DRAFT } from "@/lib/editor-default-draft";
import { MAX_AUTO_HEADLINE_HOOK_CHARS, truncateAtWordBoundary } from "@/lib/headline-hook";
import type { TtsProvider } from "@/lib/tts-providers";

// ── The examples ───────────────────────────────────────────────────────────

export type CreateExampleTile = Exclude<CreateTile, "last" | CatalogTile>;

/** The ten examples. Plan, cost and pictures are read from the style itself, never from here. */
export const CREATE_EXAMPLES: Record<CreateExampleTile, {
  name: string;
  short: string;
  styleSlug: string;
  script: string;
}> = {
  "unboxing": {
    name: "ขายของออนไลน์",
    short: "ขายของ",
    styleSlug: "clip-tiktok-affiliate-unboxing",
    script: "แกะกล่องของดีบนโต๊ะทำงาน\nแกะไวในไม่ถึง 2 นาที\nจัดเสร็จ โต๊ะโล่งขึ้นทันที",
  },
  "ayutthaya": {
    name: "ย้อนรอยเมืองเก่า",
    short: "เมืองเก่า",
    styleSlug: "clip-3d-diorama-world-history",
    script: "ค.ศ. 1511 โปรตุเกสเข้ามาเปิดประตูการค้าทางทะเล\nเชื่อมอยุธยากับอินเดีย จีน ญี่ปุ่น และโลกอิสลาม",
  },
  "first-100k": {
    name: "การเงินเข้าใจง่าย",
    short: "การเงิน",
    styleSlug: "clip-salaryman-wealth-formula",
    script: "เงินเดือนน้อย ก็เก็บแสนแรกได้\nหักเก็บอัตโนมัติก่อนใช้ทุกเดือน\nเริ่มแค่ 15% ตั้งแต่วันเงินเข้า",
  },
  "rainy-chat": {
    name: "เรื่องเล่าดราม่า",
    short: "ดราม่า",
    styleSlug: "clip-comic-story",
    script: "ข้อความเดียวในคืนฝนตก เปลี่ยนทุกอย่าง\nเราเงียบใส่กันมาสามปี\nแค่ยอมรับฟังสิบนาที ชีวิตก็ไม่เหมือนเดิม",
  },
  "chaophraya": {
    name: "เล่าประวัติศาสตร์",
    short: "ตำนาน",
    styleSlug: "clip-2d-chronicle-legend",
    script: "เรือสำเภาทอง ล่องสู่ปากแม่น้ำเจ้าพระยา\nตลาดริมน้ำเต็มไปด้วยผ้าไหมและเครื่องเทศ\nตำนานความกล้านี้ ถูกเล่าต่อมานับร้อยปี",
  },
  "coffee-comic": {
    name: "ร้านกาแฟและคาเฟ่",
    short: "คาเฟ่",
    styleSlug: "clip-comic-story",
    script: "กาแฟดริปแก้วนี้ขมไปไหมคะ\nลองพักน้ำเดือดสักสามสิบวินาที\nแล้วค่อยเทช้าๆ",
  },
  "news": {
    name: "ข่าวสรุปไว",
    short: "ข่าว",
    styleSlug: "clip-news-fast",
    script: "ด่วน ปรับเกณฑ์ใหม่วันนี้\nเกณฑ์ใหม่เริ่มใช้ทั่วประเทศ\nข้อแรก มีผลบังคับใช้ทันที\nข้อสอง มีเวลาปรับตัว 30 วัน\nข้อสาม เช็กสิทธิ์ให้ครบก่อนยื่น",
  },
  "doodle": {
    name: "การ์ตูน Doodle",
    short: "Doodle",
    styleSlug: "clip-faceless-doodle-explainer",
    script: "ย่อยเรื่องยากใน 30 วินาที\nเรื่องซับซ้อนก็เข้าใจง่าย\nข้อแรก เปิดด้วยคำถามชวนสงสัย\nข้อสอง วาดลำดับทีละขั้นให้เห็นภาพ\nข้อสาม เทียบผลก่อนกับหลัง\nแค่นี้คนดูก็จำได้ทันที",
  },
  "compare": {
    name: "เทียบสองรุ่น",
    short: "เทียบ",
    styleSlug: "clip-value-vs-price-battle",
    script: "ตัวถูก VS ตัวท็อป เลือกไหนดี\nรุ่นเริ่มต้น จ่ายเบากว่าเยอะ\nส่วนตัวท็อป วัสดุทนกว่า รับประกันยาวกว่า\nใช้แค่บางวัน ตัวเริ่มต้นก็พอ\nแต่ถ้าใช้หนักทุกวัน จบที่ตัวท็อปคุ้มกว่า",
  },
  "tips": {
    name: "ช่างบอกเคล็ดลับ",
    short: "เคล็ดลับ",
    styleSlug: "clip-technician-3-tips-authority",
    script: "ช่างแอร์บอก 3 เรื่องที่ลูกค้าถามทุกวัน\nข้อแรก แอร์ไม่เย็น ให้ล้างฟิลเตอร์ก่อน\nข้อสอง ล้างแอร์ทุก 6 เดือน\nข้อสาม มีน้ำหยด ให้เรียกช่างเช็กท่อ",
  },
};

/** "แบบล่าสุดของฉัน": the look of the person's own last clip. The box stays empty. */
export const CREATE_LAST_TILE = { name: "แบบล่าสุดของฉัน", short: "ล่าสุด" } as const;

const WITH_AI_IMAGES: readonly CreateExampleTile[] = [
  "unboxing", "ayutthaya", "first-100k", "rainy-chat", "chaophraya", "coffee-comic",
];
const WITHOUT_AI_IMAGES: readonly CreateExampleTile[] = ["news", "doodle", "compare", "tips"];
/** Shown behind them, to look at. */
const LOCKED_WITHOUT_AI_IMAGES: readonly CreateExampleTile[] = ["ayutthaya", "rainy-chat"];

/** The examples an account gets, in order. */
export function exampleTilesFor(aiImagesUsable: boolean): { id: CreateExampleTile; locked: boolean }[] {
  if (aiImagesUsable) return WITH_AI_IMAGES.map((id) => ({ id, locked: false }));
  return [
    ...WITHOUT_AI_IMAGES.map((id) => ({ id, locked: false })),
    ...LOCKED_WITHOUT_AI_IMAGES.map((id) => ({ id, locked: true })),
  ];
}

// ── AI pictures ────────────────────────────────────────────────────────────

/** A trial with fewer AI pictures left than this counts as having none: they would not fill a clip. */
const FEWEST_USABLE_TRIAL_IMAGES = 3;

/** The one "none left" rule: for the examples, for the number the page shows as left, and for `prepare`. */
export function usableTrialImages(left: number): number {
  return left >= FEWEST_USABLE_TRIAL_IMAGES ? left : 0;
}

export type CreateAiImages =
  | { paidBy: "trial"; left: number; limit: number }
  | { paidBy: "credits" | "none" };

/** Who pays for an AI picture of this account, from `resolveHeroAiImageAccess`. */
export function createAiImages(
  access: { mode: "internal" | "paid" | "trial" | "preview"; canUse: boolean; remainingTrialImages: number },
  trialLimit: number,
): CreateAiImages {
  if (access.mode === "trial") {
    return { paidBy: "trial", left: usableTrialImages(access.remainingTrialImages), limit: trialLimit };
  }
  return { paidBy: access.canUse ? "credits" : "none" };
}

export function canUseAiImages(images: CreateAiImages): boolean {
  return images.paidBy === "credits" || (images.paidBy === "trial" && images.left > 0);
}

// ── ปรับเพิ่ม ────────────────────────────────────────────────────────────────

export const CREATE_PICTURE_CHOICES = ["stock", "mix", "ai"] as const;
export const CREATE_PICTURE_COUNTS = [4, 6, 8, 12, 16] as const;
export const CREATE_TRANSITION_CHOICES = ["dissolve", "cut"] as const;

/** What the person changed. A row left on its first choice is not in here. */
export type CreateAdjust = {
  pictures?: (typeof CREATE_PICTURE_CHOICES)[number];
  pictureCount?: number;
  /** null = no music. */
  music?: { kind: "system" | "user"; filename: string } | null;
  voiceSpeed?: number;
  transition?: (typeof CREATE_TRANSITION_CHOICES)[number];
};

export type CreatePictures = {
  /** "drawn" = a motion theme draws them: no AI and no stock. */
  source: "stock" | "automix" | "kie-image" | "drawn";
  /** As `RenderReceiptDialog` gives them to `buildReceipt`. */
  weights: { video: number; photo: number; ai: number };
};

/** The pictures of each source, for the cost line. */
export const CREATE_PICTURES = {
  stock: { source: "stock", weights: { video: 1, photo: 0, ai: 0 } },
  mix: { source: "automix", weights: PRESET_WEIGHTS.recommended },
  ai: { source: "kie-image", weights: { video: 0, photo: 0, ai: 1 } },
  drawn: { source: "drawn", weights: { video: 0, photo: 0, ai: 0 } },
} as const satisfies Record<string, CreatePictures>;

/**
 * The pictures of a clip after ปรับเพิ่ม. The number is null for "ตามจังหวะเสียง". A motion theme has no row for
 * the number, so a clip with drawn pictures keeps its own.
 */
export function chosenPictures(
  tile: Pick<CreateTileData, "pictures" | "pictureCount">,
  adjust: CreateAdjust,
): { pictures: CreatePictures; pictureCount: number | null } {
  const pictures = adjust.pictures ? CREATE_PICTURES[adjust.pictures] : tile.pictures;
  return {
    pictures,
    pictureCount: pictures.source === "drawn" ? tile.pictureCount : adjust.pictureCount ?? tile.pictureCount,
  };
}

/** Writes a choice of pictures in the draft of a project. */
export function setPictures(draft: Record<string, unknown>, choice: NonNullable<CreateAdjust["pictures"]>) {
  // A motion theme would win over any other choice.
  delete draft.motionThemeId;
  delete draft.motionMascot;
  draft.brollSource = CREATE_PICTURES[choice].source;
  draft.mixPreset = choice === "stock" ? "free" : choice === "mix" ? "recommended" : "full_ai";
  draft.autoMixProviders = choice === "mix"
    ? [...PRESET_PROVIDERS.recommended!]
    : [...EDITOR_DEFAULT_DRAFT.autoMixProviders];
}

// ── What the page gets from the server ─────────────────────────────────────

export type CreateVoice = {
  engine: TtsProvider;
  /** A Gemini, ElevenLabs or Hero Voice id. */
  id: string | null;
  label: string;
};

export type CreatePageState = "ready" | "quota" | "ended";

export type CreateTileData = {
  id: CreateTile;
  kind: "example" | "last" | "catalog";
  name: string;
  short: string;
  /** The words that go in the box; empty for "last". */
  script: string;
  locked: boolean;
  pictures: CreatePictures;
  /** null = ตามจังหวะเสียง */
  pictureCount: number | null;
  /** As applying the style sets it: its pace, else the brand voice's speed, else 1. */
  voiceSpeed: number;
  media: { smallClip: string | null; bigClip: string | null; smallPicture: string | null; bigPicture: string | null };
  /** Only for "last": the voice of that clip. The examples use `CreatePageData.voice`. */
  voice?: CreateVoice;
  /** Only for "last": the first line of its script, for the tile when it has no picture. */
  firstLine?: string;
};

/** The answer of `GET /api/create-page`. */
export type CreatePageData = {
  /** The account can no longer use a previously selected catalog style. */
  catalogUnavailable?: boolean;
  state: CreatePageState;
  plan: string;
  tiles: CreateTileData[];
  selectedId: string;
  minutes: { limit: number; left: number };
  /** null while the minutes are the limit (`MINUTE_QUOTA`). */
  clips: { limit: number; left: number } | null;
  maxClipMinutes: number;
  /** null when credits are not live. */
  credits: { left: number; reserved: number } | null;
  perImageCredits: number;
  minuteCreditRate: number;
  aiImages: CreateAiImages;
  /** The account's own first choice: the voice of its brand, else its normal voice. */
  voice: CreateVoice;
  scriptHelp: { allowed: boolean; left: number | null; heroScript: boolean };
  brand: { name: string; logoUrl: string | null } | null;
  ownClipAllowed: boolean;
  /**
   * The own clip of `?from=`. `projectId` only when Create made it and no clip came of it yet: a press then fills that
   * project again, and never a finished one. `tileId` only when it is known.
   */
  resume: { projectId: string | null; script: string; scriptFromAi: boolean; tileId: CreateTile | null } | null;
};

/** What can change while the page is open. Every answer of `prepare` brings them, so a press never counts with old ones. */
export type CreateNumbers = Pick<CreatePageData, "minutes" | "credits" | "aiImages">;

/** `quota` = nothing left that can pay for a clip. `ended` = the trial is over and the account is on Free. */
export function createPageState(facts: {
  minutesLeft: number;
  clips: { limit: number; left: number } | null;
  creditsLeft: number | null;
  minuteCreditRate: number;
  trialOverOnFree: boolean;
}): CreatePageState {
  const creditsCanPay = (facts.creditsLeft ?? 0) >= facts.minuteCreditRate;
  if (facts.minutesLeft <= 0 && !creditsCanPay) return "quota";
  if (facts.clips && facts.clips.left <= 0) return "quota";
  return facts.trialOverOnFree ? "ended" : "ready";
}

/** The page with the numbers of now. */
export function withNumbers(data: CreatePageData, { minutes, credits, aiImages }: CreateNumbers): CreatePageData {
  const state = createPageState({
    minutesLeft: minutes.left, clips: data.clips, creditsLeft: credits?.left ?? null, minuteCreditRate: data.minuteCreditRate,
    trialOverOnFree: data.state === "ended",
  });
  return { ...data, minutes, credits, aiImages, state };
}

// ── The numbers ────────────────────────────────────────────────────────────

export type CreateReceipt = {
  receipt: ReceiptModel;
  estSec: number;
  /** The AI pictures this clip makes: never more than a trial has left. */
  aiImages: number;
  /** What goes in the draft: the number of scenes, 0 = by the voice. AI-only pictures always have a number,
   *  because the request then makes that many; without one a trial would get all it has left. */
  targetClipCount: number;
};

/** The minutes, AI pictures and credits of one clip. Never its own sums: `buildReceipt` counts. */
export function createReceipt(input: {
  data: Pick<CreatePageData, "plan" | "minutes" | "clips" | "credits" | "perImageCredits" | "minuteCreditRate" | "aiImages">;
  tile: Pick<CreateTileData, "pictures" | "pictureCount" | "voiceSpeed">;
  script: string;
  adjust: CreateAdjust;
}): CreateReceipt {
  const { data, tile, adjust } = input;
  const { pictures, pictureCount } = chosenPictures(tile, adjust);
  const estSec = estimateScriptPacedDurationSec(input.script, { ttsSpeed: adjust.voiceSpeed ?? tile.voiceSpeed });
  const trial = data.aiImages.paidBy === "trial" ? data.aiImages : null;
  const receiptFor = (targetClipCount: number) => buildReceipt({
    estSec,
    // While clips are counted, minutes over the plan are not paid with credits.
    remainingMinutes: data.clips ? null : data.minutes.left,
    totalMinutes: data.clips ? null : data.minutes.limit,
    usesAi: pictures.weights.ai > 0,
    presetWeights: pictures.weights,
    perImageCredits: data.perImageCredits,
    creditBalance: data.credits?.left ?? null,
    reservedCredits: data.credits?.reserved,
    minuteCreditRate: data.minuteCreditRate,
    hasAvatar: false,
    insufficientCreditBehavior: pictures.source === "kie-image" ? "block" : "stock-fallback",
    targetClipCount,
    starterImageAllowance: trial ? { remaining: trial.left, limit: trial.limit } : null,
    plan: data.plan,
  });
  let targetClipCount = pictureCount ?? 0;
  let receipt = receiptFor(targetClipCount);
  if (pictures.source === "kie-image") {
    // Without words there is no length to count from; a chosen number still stays inside the trial.
    targetClipCount = Math.min(estSec > 0 ? receipt.estimatedAiImages : targetClipCount, 60, trial?.left ?? Infinity);
    receipt = receiptFor(targetClipCount);
  }
  return {
    receipt,
    estSec,
    aiImages: Math.min(receipt.estimatedAiImages, trial?.left ?? Infinity),
    targetClipCount,
  };
}

// ── The line above the button ──────────────────────────────────────────────

/** What a press does. "write" puts the cursor in the box, "wait" is a button that cannot be pressed. */
export type CreatePress = "create" | "write" | "wait" | "plans" | "reload";
/** `full`: all the words of the server, when `bold` has room for a part of them only. */
export type CreateLine = { button: string; press: CreatePress; bold: string; rest: string; full?: string };

/** What the server said when a clip did not start; empty when no answer came. */
export type CreateRefusal = { error?: string; message?: string };

/** The line has room for this many letters in every window. */
const REFUSAL_LETTERS = 72;

/** As much of a server message as has room: whole sentences, else whole words. */
function partWithRoom(message: string): string {
  // Thai vowels and tone marks above and below a letter take no room.
  const fits = (text: string) => text.trim().replace(/\p{M}/gu, "").length <= REFUSAL_LETTERS;
  if (fits(message)) return message;
  let shown = "";
  for (const sentence of message.split(/(?=\s[—–-]\s)|(?<=[.!?…]\s)|(?<=\n)/)) {
    if (!fits(shown + sentence)) break;
    shown += sentence;
  }
  return shown.trim() || `${truncateAtWordBoundary(message, REFUSAL_LETTERS)}…`;
}

/** Why it did not start, in two parts. */
export function refusalWords(refusal: CreateRefusal): [string, string] {
  if (refusal.error === "too_many_jobs") return ["ทำพร้อมกันได้ 3 คลิป", "รอให้เสร็จสักคลิปก่อน"];
  if (refusal.error === "render_maintenance") return ["กำลังอัปเดตระบบ", "อีกไม่กี่นาทีลองใหม่ได้เลย"];
  return refusal.message ? [refusal.message, ""] : ["ยังเริ่มไม่ได้", "กดอีกครั้งได้เลย ไม่คิดซ้ำ"];
}

/** The button and the two parts of the line above it, for every state of the page. */
export function createLine(input: {
  /** null = still on its way. */
  data: CreatePageData | null;
  tile: CreateTileData | null;
  script: string;
  adjust: CreateAdjust;
  loadFailed?: boolean;
  pressed?: boolean;
  /** The button was pressed while the box was empty. */
  pressedEmpty?: boolean;
  /** Set when the last press did not start a clip. */
  refusal?: CreateRefusal | null;
}): CreateLine {
  const { data, tile, script, adjust } = input;
  const start = (bold: string, rest: string): CreateLine => ({ button: "สร้างคลิป", press: "create", bold, rest });
  const plans = (bold: string, rest: string): CreateLine => ({ button: "ดูแพ็กเกจ", press: "plans", bold, rest });

  if (input.loadFailed) {
    return { button: "ลองอีกครั้ง", press: "reload", bold: "โหลดหน้านี้ไม่สำเร็จ", rest: "สคริปต์ที่พิมพ์ไว้ยังอยู่" };
  }
  if (!data || !tile) return { ...start("กำลังเปิดคลิปตัวอย่าง", "รอสักครู่"), press: "wait" };
  if (input.pressed) return { button: "กำลังสร้าง", press: "wait", bold: "เริ่มทำคลิปให้แล้ว", rest: "กำลังเปิดหน้าถัดไป" };
  if (input.refusal) {
    const [bold, rest] = refusalWords(input.refusal);
    const shown = partWithRoom(bold);
    return { ...start(shown, rest), ...(shown === bold ? {} : { full: bold }) };
  }
  if (data.state === "quota") {
    const used = data.clips && data.clips.left <= 0 ? `${data.clips.limit} คลิป` : `${data.minutes.limit} นาที`;
    return plans(`ใช้ครบ ${used}แล้ว`, "สคริปต์นี้ยังอยู่ครบ");
  }
  if (tile.locked) return plans("แนวนี้ใช้ภาพ AI", "ใช้ได้ในแผน Pro");
  if (!script.trim()) {
    return {
      ...(input.pressedEmpty
        ? start("ใส่สคริปต์ก่อนนะ", "แล้วกดสร้างคลิปได้เลย")
        : start("ยังไม่มีสคริปต์", `เหลือ ${data.minutes.left} นาที`)),
      press: "write",
    };
  }

  const { receipt, estSec, aiImages } = createReceipt({ data, tile, script, adjust });
  if (estSec > data.maxClipMinutes * 60) {
    return {
      ...start(`คลิปนี้ยาวประมาณ ${Math.ceil(estSec / 60)} นาที`, `แผนนี้ทำได้คลิปละไม่เกิน ${data.maxClipMinutes} นาที`),
      press: "wait",
    };
  }
  const uses = `ใช้โควตาประมาณ ${receipt.estMinutes} นาที`;
  const left = `เหลือ ${data.minutes.left} นาที`;
  // A trial that goes over its minutes can use all three: minutes, its pictures and credits.
  const trialImages = data.aiImages.paidBy === "trial" && aiImages > 0
    ? { used: `ภาพ AI ${aiImages} ภาพ`, left: ` ภาพ AI ${data.aiImages.left} ภาพ` } : null;
  if (data.credits && receipt.totalEstimatedCredits > 0) {
    const credits = (value: number) => `${value.toLocaleString("en-US")} เครดิต`;
    return start(
      `${uses}${trialImages ? ` ${trialImages.used}` : ""} และ ${credits(receipt.totalEstimatedCredits)}`,
      `${left}${trialImages?.left ?? ""} ${credits(data.credits.left)}`,
    );
  }
  if (trialImages) return start(`${uses} และ${trialImages.used}`, `${left}${trialImages.left}`);
  if (data.state === "ended") {
    return start(
      "ครบ 7 วันแล้ว ตอนนี้เป็นแผน Free",
      data.clips
        ? `ยังสร้างได้ ${data.clips.left} คลิป รวม ${data.minutes.left} นาที ใน 30 วัน`
        : `ยังสร้างได้ ${data.minutes.left} นาที ใน 30 วัน คลิปละไม่เกิน ${data.maxClipMinutes} นาที`,
    );
  }
  return start(uses, `จากที่เหลือ ${data.minutes.left} นาที`);
}

// ── The headline ───────────────────────────────────────────────────────────

/** More than any headline needs; a last clip can hold a line without end. */
const HEADLINE_READS_CHARS = 400;

/**
 * The headline of a clip: the first line of its script that has words, whole when it fits, else cut at the end of
 * a word. The editor's own first headline runs on into the next line, which cuts these short scripts in odd places.
 */
export function createHeadline(script: string): string {
  const firstWord = script.search(/[^\s#*_`>]/);
  if (firstWord < 0) return "";
  const [line] = script.slice(firstWord, firstWord + HEADLINE_READS_CHARS).split("\n", 1);
  const words = line.replace(/[#*_`>]+/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(words).length <= MAX_AUTO_HEADLINE_HOOK_CHARS
    ? words
    : truncateAtWordBoundary(words, MAX_AUTO_HEADLINE_HOOK_CHARS);
}
