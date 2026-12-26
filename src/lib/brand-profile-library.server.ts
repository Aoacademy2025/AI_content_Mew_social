import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { BRAND_PROFILE_CAPS } from "@/lib/brand-profile-limits";
import {
  TREATMENT_PRESET_IDS,
  createCatalogTreatmentPin,
  treatmentPresetThaiLabel,
  type TreatmentPresetId,
} from "@/lib/brand-treatment-catalog";
import {
  SUPPORTED_VISUAL_FORMAT_IDS,
  VISUAL_FORMATS,
  VISUAL_FORMAT_IDS,
  brandLookIdentityKey,
  brandVisualIdentityKey,
  isActiveVisualFormatId,
  type BrandVisualLanguage,
  type VisualFormatId,
} from "@/lib/brand-visual-system";
import {
  brandVisualPinAdmissionFields,
  type PinAdmission,
} from "@/lib/brand-visual-pin-admission";
import {
  STYLE_PACK_IDS,
  MUSIC_MOODS,
  isActiveStylePackId,
  stylePack,
  stylePackSubtitlePreset,
  type ActiveStylePackId,
  type StylePack,
  type StylePackId,
} from "@/lib/style-pack-catalog";
import { STYLE_PACK_UNAVAILABLE_MESSAGE, applyStylePackToPayload, stylePackOfPayload } from "@/lib/style-pack-apply";
import { stylePackSnapshotOf } from "@/lib/style-pack-snapshot";
import { BRAND_DEFAULT_BROLL_SOURCES, type BrandDefaultBrollSource, type BrandVideoDefaults } from "@/lib/brand-profile-seed";
import { BROLL_TRANSITIONS } from "@/lib/broll-window-style";
import { HEADLINE_HOOK_PRESETS } from "@/lib/headline-hook";
import {
  MOTION_MASCOT_IDS,
  MOTION_THEME_IDS,
  isMotionMascotId,
  isMotionThemeId,
} from "@/lib/motion-broll-catalog";
import { SFX_MODES } from "@/lib/transition-sfx";
import {
  TEMPLATE_TTS_SPEED_BY_PACING,
  TEMPLATE_VOICE_STYLE_BY_ID,
} from "@/lib/video-template-apply";
import { limitsForPlan } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";
import { withTransientDbRetry } from "@/lib/prisma-transient-retry";
import { normalizeLogoOverlayConfig, type LogoOverlayConfig } from "@/lib/logo-overlay";
import {
  normalizeSubtitleStylePresetConfig,
  type SubtitleStylePresetConfig,
} from "@/lib/editor-style-preset-contract";
import { normalizeHexColor } from "@/lib/hex-color";
import {
  parseProjectLook,
  parseProjectVisualContext,
  parseRevision,
  resolveProjectVisualContextFromSnapshots,
  treatmentFromPreflight,
  type ProjectVisualContext,
} from "@/lib/project-visual-context";

const shortNullable = z.string().trim().max(180).nullable();
const safeConfigValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const storedPaletteColorSchema = z.string().trim().min(1).max(64);
const creatorPaletteColorSchema = storedPaletteColorSchema.transform((value, context) => {
  const normalized = normalizeHexColor(value);
  if (!normalized) {
    context.addIssue({
      code: "custom",
      message: "สีประจำแบรนด์ต้องเป็น HEX เช่น #38BDF8",
    });
    return z.NEVER;
  }
  return normalized;
});

type BrandProfileTextCaps = {
  nameMax: number;
  nicheMax: number;
  audienceMax: number;
  toneMax: number;
  bannedWordsMax: number;
  bannedWordCharsMax: number;
  longFieldMax: number;
  messages?: {
    name: string;
    niche: string;
    audience: string;
    tone: string;
    bannedWords: string;
    analysisNotes: string;
    sampleText: string;
  };
};

function brandProfileBaseSchema(caps: BrandProfileTextCaps) {
  const m = caps.messages;
  return z.object({
    schemaVersion: z.literal(1),
    name: z.string().trim().min(1).max(caps.nameMax, m?.name),
    // The /brands surface asks for a name and a Visual Format only; niche,
    // audience and tone are optional refinements that may legitimately be empty.
    niche: z.string().trim().max(caps.nicheMax, m?.niche),
    audience: z.string().trim().max(caps.audienceMax, m?.audience),
    script: z.object({
      styleId: shortNullable,
      tone: z.string().trim().max(caps.toneMax, m?.tone),
      bannedWords: z.array(z.string().trim().min(1).max(caps.bannedWordCharsMax))
        .max(caps.bannedWordsMax, m?.bannedWords),
      ctaStyle: z.string().trim().min(1).max(40),
      language: z.string().trim().min(1).max(20),
      analysisNotes: z.string().trim()
        .max(caps.longFieldMax, m?.analysisNotes)
        .nullable().optional(),
      sampleText: z.string().trim()
        .max(caps.longFieldMax, m?.sampleText)
        .nullable().optional(),
    }),
    voice: z.object({
      provider: z.string().trim().min(1).max(40),
      voiceId: shortNullable,
      geminiVoiceStyle: z.string().trim().max(40).nullable().optional(),
      ttsSpeed: z.number().min(0.85).max(1.25).nullable().optional(),
    }),
    subtitle: z.object({
      presetId: shortNullable,
      config: z.record(z.string().max(80), safeConfigValue).refine(
        (value) => JSON.stringify(value).length <= 8_000,
        "Subtitle defaults are too large",
      ),
    }),
    brandMark: z.object({
      assetId: shortNullable,
      enabled: z.boolean(),
      position: z.string().trim().min(1).max(40),
      sizePct: z.number().min(1).max(100),
      opacity: z.number().min(0).max(1),
    }),
    videoDefaults: z.object({
      musicMood: z.enum(MUSIC_MOODS).nullable().optional(),
      headlineHookEnabled: z.boolean().optional(),
      headlineHookPreset: z.enum(HEADLINE_HOOK_PRESETS).nullable().optional(),
      highlightKeywords: z.boolean().optional(),
      statCards: z.boolean().optional(),
      sfxMode: z.enum(SFX_MODES).nullable().optional(),
      punchZoom: z.boolean().optional(),
      brollTransition: z.enum(BROLL_TRANSITIONS).nullable().optional(),
    }).optional(),
  });
}

// Creator-write boundary: the shared caps from src/lib/brand-profile-limits.ts,
// so this path and the legacy /api/brand-profiles write path
// (checkBrandProfileFieldLimits) reject the same input with the same Thai
// message on the columns both inject into the Hero Script prompt (F16).
function shortFieldCapMessage(label: string): string {
  return `กรุณาระบุ${label}ให้สั้นลง (สูงสุด ${BRAND_PROFILE_CAPS.shortFieldChars.toLocaleString()} ตัวอักษร)`;
}
function longFieldCapMessage(label: string): string {
  return `กรุณาระบุ${label}ให้สั้นลง (สูงสุด ${BRAND_PROFILE_CAPS.longFieldChars.toLocaleString()} ตัวอักษร)`;
}
function audienceCapMessage(label: string): string {
  return `กรุณาระบุ${label}ให้สั้นลง (สูงสุด ${BRAND_PROFILE_CAPS.audienceChars.toLocaleString()} ตัวอักษร)`;
}
const CREATOR_WRITE_TEXT_CAPS: BrandProfileTextCaps = {
  nameMax: BRAND_PROFILE_CAPS.shortFieldChars,
  nicheMax: BRAND_PROFILE_CAPS.shortFieldChars,
  audienceMax: BRAND_PROFILE_CAPS.audienceChars,
  toneMax: BRAND_PROFILE_CAPS.shortFieldChars,
  bannedWordsMax: BRAND_PROFILE_CAPS.bannedWords,
  bannedWordCharsMax: BRAND_PROFILE_CAPS.bannedWordChars,
  longFieldMax: BRAND_PROFILE_CAPS.longFieldChars,
  messages: {
    name: shortFieldCapMessage("ชื่อโปรไฟล์"),
    niche: shortFieldCapMessage("นิช"),
    audience: audienceCapMessage("กลุ่มเป้าหมาย"),
    tone: shortFieldCapMessage("โทนเสียง"),
    bannedWords: `กรุณาระบุคำต้องห้ามไม่เกิน ${BRAND_PROFILE_CAPS.bannedWords} คำ`,
    analysisNotes: longFieldCapMessage("โน้ตสไตล์การเขียน"),
    sampleText: longFieldCapMessage("ข้อความตัวอย่าง"),
  },
};

// Persisted-read boundary: the WIDEST cap ever enforced on this column by
// either write path — this library's own pre-shared-cap literals, or the
// legacy /api/brand-profiles route's checkBrandProfileFieldLimits caps.
// A row published before the shared caps landed (or via the legacy route,
// which allows longer audience/tone and more banned words than this
// library's creator-write schema) must still parse when a creator pins it
// to a project or hands off from Hero Script — only NEW creator writes are
// bounded by CREATOR_WRITE_TEXT_CAPS above. Mirrors the
// SUPPORTED_VISUAL_FORMAT_IDS vs VISUAL_FORMAT_IDS split just below, for the
// same reason (historical formats/values remain readable even though
// creator-write schemas reject them for new writes).
const STORED_READ_TEXT_CAPS: BrandProfileTextCaps = {
  nameMax: 300,
  nicheMax: 300,
  audienceMax: 500,
  toneMax: 500,
  bannedWordsMax: 100,
  bannedWordCharsMax: 80,
  longFieldMax: 4_000,
};

const brandProfileCreatorWriteBaseSchema = brandProfileBaseSchema(CREATOR_WRITE_TEXT_CAPS);
const brandProfileStoredReadBaseSchema = brandProfileBaseSchema(STORED_READ_TEXT_CAPS);

/** Creator write boundary: only a pack that has cleared the Treatment
 * Qualification Benchmark can be chosen for a new Draft or Revision (ADR 0058). */
const activeStylePackIdSchema = z.enum(STYLE_PACK_IDS).nullable().default(null).refine(
  (id) => id === null || stylePack(id).status === "active",
  STYLE_PACK_UNAVAILABLE_MESSAGE,
);

/** Persisted read boundary: the pack id stays a known catalog id, but its
 * CURRENT status is not re-litigated — a Revision published while a pack was
 * active must stay readable and pinnable if the catalog later demotes that
 * pack (ADR 0005). Same creator-write/stored-read split as the retired Visual
 * Formats below (VISUAL_FORMAT_IDS vs SUPPORTED_VISUAL_FORMAT_IDS). */
const storedStylePackIdSchema = z.enum(STYLE_PACK_IDS).nullable().default(null);

function brandProfileVisualSchema<T extends z.ZodTypeAny, P extends z.ZodTypeAny, S extends z.ZodTypeAny>(
  formatIdSchema: T,
  paletteColorSchema: P,
  stylePackIdSchema: S,
) {
  return z.object({
    primaryVisualFormatId: formatIdSchema,
    treatmentPolicy: z.enum(["adaptive", "locked"]).default("adaptive"),
    lockedTreatmentPresetId: z.enum(TREATMENT_PRESET_IDS).nullable().default(null),
    // A Style Pack is one tap over the two axes above, never a third axis
    // (ADR 0058): the pack resolves INTO format + treatment + palette +
    // subtitle + tone. These two columns only record which pack produced the
    // look, and at which catalog version, so publish can snapshot it.
    stylePackId: stylePackIdSchema,
    stylePackVersion: z.literal("v1.0.0").nullable().default(null),
    defaultBrollSource: z.enum(BRAND_DEFAULT_BROLL_SOURCES).optional(),
    motionThemeId: z.enum(MOTION_THEME_IDS).nullable().optional(),
    motionMascot: z.enum(MOTION_MASCOT_IDS).nullable().optional(),
    languageMode: z.enum(["defined", "none"]).optional(),
    palette: z.array(paletteColorSchema).min(1).max(6),
    // No `.min(1)`: personality is editable inside ตั้งค่าเพิ่มเติม and a
    // creator may clear it. The only required field is the brand name
    // (decision 4) — the form's withSeedFallbacks() supplies a non-empty
    // default before submit, so the server only needs to bound the length.
    personality: z.string().trim().max(500),
    // Retired from the form (ADR 0006) but kept in the persisted payload with
    // defaults so pinned v1/v2 revisions still deserialize byte-for-byte.
    peopleAndSetting: z.string().trim().max(500).default(""),
    memorableCues: z.array(z.string().trim().min(1).max(160)).max(6).default([]),
    visualNotes: z.string().trim().max(800),
    // Read-only compatibility field for legacy Revisions. New treatment
    // choices come only from treatmentPolicy + the closed catalog.
    defaultTreatment: z.string().trim().max(300),
  }).superRefine((visual, context) => {
    if (visual.treatmentPolicy === "locked" && !visual.lockedTreatmentPresetId) {
      context.addIssue({
        code: "custom",
        path: ["lockedTreatmentPresetId"],
        message: "กรุณาเลือกแนวเล่าเรื่องสำหรับใช้ทุกคลิป",
      });
    }
  });
}

/** Creator write boundary: retired formats cannot be selected for a new Draft,
 * Project Look or published Revision, and text fields are bounded by the
 * shared, tighter caps (F16). */
export const brandProfilePayloadSchema = brandProfileCreatorWriteBaseSchema.extend({
  visual: brandProfileVisualSchema(
    z.enum(VISUAL_FORMAT_IDS),
    creatorPaletteColorSchema,
    activeStylePackIdSchema,
  ),
});

/** Persisted read boundary: historical revisions keep their exact format ID
 * AND their historically-widest text-field caps, so existing previews,
 * projects and Scene Rerolls remain reproducible even for a row only the
 * legacy /api/brand-profiles route (or this library before the shared caps
 * landed) could have written. */
export const storedBrandProfilePayloadSchema = brandProfileStoredReadBaseSchema.extend({
  visual: brandProfileVisualSchema(
    z.enum(SUPPORTED_VISUAL_FORMAT_IDS),
    storedPaletteColorSchema,
    storedStylePackIdSchema,
  ),
});

export type BrandProfilePayload = z.infer<typeof storedBrandProfilePayloadSchema>;

export function resolveBrandProfileTreatmentPolicy(payload: BrandProfilePayload):
  | { policy: "adaptive" }
  | { policy: "locked"; treatmentPresetId: TreatmentPresetId } {
  if (payload.visual.treatmentPolicy === "locked" && payload.visual.lockedTreatmentPresetId) {
    return {
      policy: "locked",
      treatmentPresetId: payload.visual.lockedTreatmentPresetId,
    };
  }
  return { policy: "adaptive" };
}

/** Legacy Hero Script may edit/delete only pre-V1 rows. Once immutable
 * revisions exist, every mutation must go through Draft → Publish so pinned
 * EditorProjects can never lose or diverge from their historical revision. */
export function isVersionedBrandProfile(input: {
  activeRevisionNumber: number;
  frozenAt?: Date | null;
  revisionCount?: number;
}): boolean {
  return input.activeRevisionNumber > 0
    || (input.revisionCount ?? 0) > 0
    || Boolean(input.frozenAt);
}

/** Atomic predicate for the legacy Hero Script mutation seam. Keep this in the
 * UPDATE/DELETE statement itself: a prior read cannot protect against a
 * concurrent Draft → Publish transaction. */
export function legacyBrandProfileMutableWhere(
  userId: string,
  profileId: string,
): Prisma.BrandProfileWhereInput {
  return {
    id: profileId,
    userId,
    activeRevisionNumber: 0,
    frozenAt: null,
    archivedAt: null,
    revisions: { none: {} },
  };
}

export class BrandProfileLibraryError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "FROZEN" | "INVALID_DRAFT" | "REVISION_CONFLICT" | "NO_REVISION" | "PREFERRED_REQUIRED" | "PREFLIGHT_REQUIRED" | "LOOK_CHANGE_CONFIRMATION_REQUIRED" | "RESULT_REQUIRED",
    message: string,
    readonly details?: { existingImageCount?: number; currentPreflightId?: string },
  ) {
    super(message);
    this.name = "BrandProfileLibraryError";
  }
}

function parsedPayload(input: unknown): BrandProfilePayload {
  const result = brandProfilePayloadSchema.safeParse(input);
  if (!result.success) {
    throw new BrandProfileLibraryError(
      "INVALID_DRAFT",
      result.error.issues[0]?.message || "ข้อมูลแบรนด์ไม่ครบ",
    );
  }
  return result.data;
}

function parsedStoredPayload(value: string): BrandProfilePayload {
  try {
    const result = storedBrandProfilePayloadSchema.safeParse(JSON.parse(value));
    if (!result.success) {
      throw new BrandProfileLibraryError(
        "INVALID_DRAFT",
        result.error.issues[0]?.message || "ข้อมูลแบรนด์ไม่ครบ",
      );
    }
    return result.data;
  } catch (error) {
    if (error instanceof BrandProfileLibraryError) throw error;
    throw new BrandProfileLibraryError("INVALID_DRAFT", "ข้อมูลร่างแบรนด์เสียหาย");
  }
}

function projectDraftRecord(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {}
  throw new BrandProfileLibraryError("INVALID_DRAFT", "ข้อมูลโปรเจกต์ไม่สมบูรณ์");
}

/** Materialize the defaults carried by one immutable Brand Revision without
 * replacing the project's authored script or unrelated per-clip settings.
 * This pure seam is shared by Editor pinning, Brand Setup, and Hero Script handoff. */
export function applyBrandRevisionDefaultsToProjectDraft(input: {
  draft: Record<string, unknown>;
  payload: BrandProfilePayload;
  aiImageAdmitted?: boolean;
}): Record<string, unknown> {
  // This seam applies an already-persisted immutable Revision. Historical
  // formats remain readable here even though creator write schemas reject them.
  const payload = storedBrandProfilePayloadSchema.parse(input.payload);
  const next = { ...input.draft };
  const pack = stylePackOfPayload(payload);
  const activePack = pack && isActiveStylePackId(pack.id) ? pack : null;
  const vd = payload.videoDefaults;
  const aiAdmitted = input.aiImageAdmitted !== false;

  const provider = payload.voice.provider;
  if (provider === "gemini" || provider === "elevenlabs" || provider === "omnivoice") {
    next.voiceEngine = provider;
    // A Revision owns one default voice decision. Clear stale per-provider
    // overrides first; a null voiceId means "use this provider's account
    // default", not "keep whichever prior Brand happened to be selected".
    delete next.geminiVoiceName;
    delete next.voiceId;
    delete next.omniVoiceId;
    const voiceId = payload.voice.voiceId?.trim();
    if (voiceId) {
      if (provider === "gemini") next.geminiVoiceName = voiceId;
      if (provider === "elevenlabs") next.voiceId = voiceId;
      if (provider === "omnivoice") next.omniVoiceId = voiceId;
    }
  }
  const resolvedVoiceStyle = payload.voice.geminiVoiceStyle?.trim()
    || (activePack && isActiveStylePackId(activePack.id) ? TEMPLATE_VOICE_STYLE_BY_ID[activePack.id] : undefined);
  if (resolvedVoiceStyle) next.geminiVoiceStyle = resolvedVoiceStyle;
  const resolvedTtsSpeed = typeof payload.voice.ttsSpeed === "number" && Number.isFinite(payload.voice.ttsSpeed)
    ? payload.voice.ttsSpeed
    : (pack ? TEMPLATE_TTS_SPEED_BY_PACING[pack.pacing] : undefined);
  if (resolvedTtsSpeed && resolvedTtsSpeed !== 1) next.ttsSpeed = resolvedTtsSpeed;
  else delete next.ttsSpeed;

  const rawSubtitleConfig = payload.subtitle.config ?? {};
  const rawMotionTheme = isMotionThemeId(payload.visual.motionThemeId)
    ? payload.visual.motionThemeId
    : isMotionThemeId(rawSubtitleConfig.motionThemeId)
      ? rawSubtitleConfig.motionThemeId
      : null;
  const rawMotionMascot = isMotionMascotId(payload.visual.motionMascot)
    ? payload.visual.motionMascot
    : isMotionMascotId(rawSubtitleConfig.motionMascot)
      ? rawSubtitleConfig.motionMascot
      : null;
  const defaultBrollSource = payload.visual.defaultBrollSource;
  const effectiveMotionTheme = defaultBrollSource === "motion"
    ? (rawMotionTheme ?? "apple-bento-glass")
    : defaultBrollSource
      ? null
      : rawMotionTheme;

  if (effectiveMotionTheme) next.motionThemeId = effectiveMotionTheme;
  else delete next.motionThemeId;
  if (rawMotionMascot) next.motionMascot = rawMotionMascot;
  else delete next.motionMascot;

  if (defaultBrollSource === "motion") {
    next.brollSource = "stock";
    next.mixPreset = "free";
  } else if (defaultBrollSource === "stock") {
    next.brollSource = "stock";
    next.mixPreset = "free";
  } else if (defaultBrollSource === "automix") {
    next.brollSource = aiAdmitted ? "automix" : "stock";
    next.mixPreset = aiAdmitted ? "recommended" : "free";
  } else if (defaultBrollSource === "kie-image") {
    next.brollSource = aiAdmitted ? "kie-image" : "stock";
  }

  const baseSubtitle = normalizeSubtitleStylePresetConfig(rawSubtitleConfig)
    ?? (pack ? stylePackSubtitlePreset(pack) : null);
  const resolvedSfxMode = vd?.sfxMode ?? (effectiveMotionTheme ? "subtle" : pack?.sfxMode);
  if (baseSubtitle) {
    next.brandSubtitleDefault = {
      ...baseSubtitle,
      ...(vd?.highlightKeywords !== undefined
        ? { highlightKeywords: vd.highlightKeywords }
        : pack && baseSubtitle.highlightKeywords === undefined
          ? { highlightKeywords: pack.highlightKeywords }
          : {}),
      ...(vd?.statCards !== undefined
        ? { statCards: vd.statCards }
        : pack && baseSubtitle.statCards === undefined
          ? { statCards: pack.statCards }
          : {}),
      ...(resolvedSfxMode ? { sfxMode: resolvedSfxMode } : {}),
    };
  } else {
    delete next.brandSubtitleDefault;
  }

  if (activePack) next.templateId = activePack.id;
  else delete next.templateId;

  if (resolvedSfxMode) next.sfxMode = resolvedSfxMode;
  else delete next.sfxMode;

  const resolvedTransition = vd?.brollTransition ?? pack?.brollTransition;
  if (resolvedTransition) next.brollTransition = resolvedTransition;
  else delete next.brollTransition;

  const resolvedPunchZoom = vd?.punchZoom ?? pack?.punchZoom;
  if (resolvedPunchZoom) next.punchZoom = true;
  else delete next.punchZoom;

  const logo = normalizeLogoOverlayConfig(payload.brandMark);
  if (logo) next.logoOverlay = logo;
  else delete next.logoOverlay;

  next.pacing = pack?.pacing ?? "normal";
  next.musicMoodDefault = vd?.musicMood !== undefined ? vd.musicMood : (pack?.musicMood ?? null);
  return next;
}

function revisionRecipe(payload: BrandProfilePayload) {
  const format = VISUAL_FORMATS.find((item) => item.id === payload.visual.primaryVisualFormatId);
  if (!format) throw new BrandProfileLibraryError("INVALID_DRAFT", "แนวภาพนี้ไม่อยู่ใน V1");
  const treatmentPolicy = resolveBrandProfileTreatmentPolicy(payload);
  return {
    schemaVersion: 1,
    visualFormatId: format.id,
    recipeVersion: format.recipeVersion,
    brandVisualLanguage: payload.visual.languageMode === "none" ? null : {
        palette: payload.visual.palette,
        personality: payload.visual.personality,
        peopleAndSetting: payload.visual.peopleAndSetting,
        memorableCues: payload.visual.memorableCues,
        visualNotes: payload.visual.visualNotes,
      },
    defaultTreatment: payload.visual.defaultTreatment,
    treatmentPolicy: treatmentPolicy.policy,
    lockedTreatmentPin: treatmentPolicy.policy === "locked"
      ? createCatalogTreatmentPin(treatmentPolicy.treatmentPresetId, "locked")
      : null,
    stylePack: stylePackSnapshot(payload),
  };
}

/** Copy the pack's rendering inputs INTO the immutable recipe at publish time.
 * A Revision is a promise about what a clip will look like (ADR 0005), so a
 * later catalog edit — new stock mood, different pacing, a demoted pack — must
 * never reach back and change an existing Revision. */
function stylePackSnapshot(payload: BrandProfilePayload) {
  const pack = stylePackOfPayload(payload);
  return pack ? stylePackSnapshotOf(pack) : null;
}

function completedJobPromotionRecipe(
  payload: BrandProfilePayload,
  context: ProjectVisualContext,
) {
  const payloadLanguage: BrandVisualLanguage | null = payload.visual.languageMode === "none"
    ? null
    : {
        palette: payload.visual.palette,
        personality: payload.visual.personality,
        peopleAndSetting: payload.visual.peopleAndSetting,
        memorableCues: payload.visual.memorableCues,
        visualNotes: payload.visual.visualNotes,
      };
  const payloadIdentity = brandLookIdentityKey({
    visualFormatId: payload.visual.primaryVisualFormatId,
    recipeVersion: context.recipeVersion,
    treatment: payload.visual.defaultTreatment,
    brandVisualLanguage: payloadLanguage,
  });
  const completedIdentity = brandLookIdentityKey(context);
  if (payloadIdentity !== completedIdentity) {
    throw new BrandProfileLibraryError(
      "REVISION_CONFLICT",
      "แนวภาพที่กรอกไม่ตรงกับคลิปที่เลือก กรุณาบันทึกแนวภาพจากคลิปเดิมโดยไม่เปลี่ยนค่าด้านภาพ",
    );
  }
  const treatmentPolicy = resolveBrandProfileTreatmentPolicy(payload);
  const lockedTreatmentPin = treatmentPolicy.policy === "locked"
    ? createCatalogTreatmentPin(treatmentPolicy.treatmentPresetId, "locked")
    : null;
  if (
    lockedTreatmentPin
    && (
      !context.treatmentPin
      || context.treatmentPin.presetId !== lockedTreatmentPin.presetId
      || context.treatmentPin.version !== lockedTreatmentPin.version
    )
  ) {
    throw new BrandProfileLibraryError(
      "REVISION_CONFLICT",
      "แนวเล่าเรื่องที่ตั้งให้ใช้ทุกคลิปไม่ตรงกับคลิปที่เลือก",
    );
  }
  return {
    schemaVersion: 1,
    visualFormatId: context.visualFormatId,
    recipeVersion: context.recipeVersion,
    brandVisualLanguage: context.brandVisualLanguage,
    defaultTreatment: context.treatment,
    treatmentPolicy: treatmentPolicy.policy,
    lockedTreatmentPin,
    // Every Revision recipe carries the same pack key, so a reader never has to
    // tell "no pack" apart from "recipe written by the promotion path".
    stylePack: stylePackSnapshot(payload),
  };
}

export type BrandProfileAvailabilityState = {
  cap: number;
  selectionRequired: boolean;
  activeProfileIds: string[];
  frozenProfileIds: string[];
};

/** The exact set of profiles that count against the plan cap. Shared by the
 *  transactional reconcile and by the read-only fast path below so the two can
 *  never disagree about which rows are "active". */
function activeBrandProfileWhere(userId: string): Prisma.BrandProfileWhereInput {
  return { userId, activeRevisionNumber: { gt: 0 }, archivedAt: null };
}

const ACTIVE_BRAND_PROFILE_ORDER: Prisma.BrandProfileOrderByWithRelationInput[] = [
  { lastUsedAt: "desc" },
  { updatedAt: "desc" },
  { createdAt: "asc" },
];

/** Plan-authoritative availability used by every read and mutation surface.
 * Downgrades with too many currently-active profiles pause ALL mutations until
 * the creator chooses; upgrades automatically thaw as many profiles as the new
 * cap permits, so Editor does not depend on visiting /brands first. */
async function reconcileBrandProfileAvailabilityForPlanInTransaction(
  tx: Prisma.TransactionClient,
  userId: string,
  preferredProfileIds?: readonly string[],
): Promise<BrandProfileAvailabilityState> {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { plan: true } });
  if (!user) throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบบัญชีนี้");
  const profiles = await tx.brandProfile.findMany({
    where: activeBrandProfileWhere(userId),
    orderBy: ACTIVE_BRAND_PROFILE_ORDER,
  });
  const cap = limitsForPlan(user.plan).brandProfiles;
  if (!Number.isFinite(cap) || profiles.length <= cap) {
    // Only take the write lock when there is actually something to thaw. This
    // updateMany used to run unconditionally, so every availability check —
    // including the one on every GET /api/brand-library — queued for the single
    // SQLite writer even when it matched zero rows (HERO-10).
    if (profiles.some((profile) => profile.frozenAt)) {
      await tx.brandProfile.updateMany({
        where: { userId, activeRevisionNumber: { gt: 0 }, archivedAt: null, frozenAt: { not: null } },
        data: { frozenAt: null },
      });
    }
    return {
      cap,
      selectionRequired: false,
      activeProfileIds: profiles.map((profile) => profile.id),
      frozenProfileIds: [],
    };
  }

  if (preferredProfileIds) {
    const requested = preferredProfileIds
      .map((id) => id.trim())
      .filter((id, index, values) => Boolean(id) && values.indexOf(id) === index);
    const owned = new Set(profiles.map((profile) => profile.id));
    if (requested.some((id) => !owned.has(id))) {
      throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบแบรนด์ที่เลือก");
    }
    const keep = [
      ...requested,
      ...profiles.filter((profile) => !requested.includes(profile.id)).map((profile) => profile.id),
    ].slice(0, cap);
    const keepSet = new Set(keep);
    const frozen = profiles.filter((profile) => !keepSet.has(profile.id)).map((profile) => profile.id);
    if (keep.length) {
      await tx.brandProfile.updateMany({
        where: {
          userId,
          activeRevisionNumber: { gt: 0 },
          archivedAt: null,
          id: { in: keep },
          frozenAt: { not: null },
        },
        data: { frozenAt: null },
      });
    }
    if (frozen.length) {
      await tx.brandProfile.updateMany({
        where: {
          userId,
          activeRevisionNumber: { gt: 0 },
          archivedAt: null,
          id: { in: frozen },
          frozenAt: null,
        },
        data: { frozenAt: new Date() },
      });
    }
    return {
      cap,
      selectionRequired: false,
      activeProfileIds: keep,
      frozenProfileIds: frozen,
    };
  }

  const active = profiles.filter((profile) => !profile.frozenAt);
  if (active.length > cap) {
    return {
      cap,
      selectionRequired: true,
      activeProfileIds: active.map((profile) => profile.id),
      frozenProfileIds: profiles.filter((profile) => Boolean(profile.frozenAt)).map((profile) => profile.id),
    };
  }

  const keep = [
    ...active.map((profile) => profile.id),
    ...profiles.filter((profile) => Boolean(profile.frozenAt)).map((profile) => profile.id),
  ].slice(0, cap);
  const keepSet = new Set(keep);
  const frozen = profiles.filter((profile) => !keepSet.has(profile.id)).map((profile) => profile.id);
  if (keep.length) {
    await tx.brandProfile.updateMany({
      where: { userId, id: { in: keep }, archivedAt: null, frozenAt: { not: null } },
      data: { frozenAt: null },
    });
  }
  if (frozen.length) {
    await tx.brandProfile.updateMany({
      where: { userId, id: { in: frozen }, archivedAt: null, frozenAt: null },
      data: { frozenAt: new Date() },
    });
  }
  return {
    cap,
    selectionRequired: false,
    activeProfileIds: keep,
    frozenProfileIds: frozen,
  };
}

export async function getBrandProfileAvailabilityState(input: {
  userId: string;
}): Promise<BrandProfileAvailabilityState> {
  // This runs on EVERY GET /api/brand-library. In the steady state — profiles
  // within the plan cap and nothing frozen — reconciliation has nothing to do,
  // so answer it from plain reads and keep the app's most frequent read out of
  // the single SQLite writer's queue entirely (HERO-10).
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { plan: true },
  });
  if (!user) throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบบัญชีนี้");
  const profiles = await prisma.brandProfile.findMany({
    where: activeBrandProfileWhere(input.userId),
    orderBy: ACTIVE_BRAND_PROFILE_ORDER,
    select: { id: true, frozenAt: true },
  });
  const cap = limitsForPlan(user.plan).brandProfiles;
  const withinCap = !Number.isFinite(cap) || profiles.length <= cap;
  if (withinCap && !profiles.some((profile) => profile.frozenAt)) {
    return {
      cap,
      selectionRequired: false,
      activeProfileIds: profiles.map((profile) => profile.id),
      frozenProfileIds: [],
    };
  }
  // Something really does need reconciling (a downgrade to resolve, or frozen
  // profiles an upgrade should bring back). Reconciliation is idempotent, so a
  // lost race against another writer is worth retrying rather than failing.
  return withTransientDbRetry(
    () => prisma.$transaction((tx) =>
      reconcileBrandProfileAvailabilityForPlanInTransaction(tx, input.userId)),
    { label: "getBrandProfileAvailabilityState" },
  );
}

/**
 * Remove a Brand from every new-selection surface without deleting immutable
 * revisions. Historical EditorProjects keep their revision foreign key and
 * therefore continue to reproduce the exact look they were created with.
 * Repeated calls are idempotent so an ambiguous DELETE response is safe to retry.
 */
export async function archiveBrandProfile(input: { userId: string; profileId: string }) {
  return prisma.$transaction(async (tx) => {
    const profile = await tx.brandProfile.findFirst({
      where: { id: input.profileId, userId: input.userId },
      select: { id: true, archivedAt: true },
    });
    if (!profile) throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบแบรนด์นี้");
    if (profile.archivedAt) return { profileId: profile.id, archivedAt: profile.archivedAt, replayed: true };
    const archivedAt = new Date();
    await tx.brandProfile.update({
      where: { id: profile.id },
      data: { archivedAt, frozenAt: null },
    });
    return { profileId: profile.id, archivedAt, replayed: false };
  });
}

/** Resolve the one immutable Revision a newly-created project may pin.
 * Legacy Hero Script rows (revision 0) intentionally return null: adopting
 * them into Brand Library requires the creator's explicit import/publish
 * confirmation. Versioned rows are checked against plan-authoritative
 * availability inside the caller's transaction, so a downgrade cannot race a
 * new project handoff. */
export async function resolveBrandProfileRevisionForNewProjectInTransaction(
  tx: Prisma.TransactionClient,
  input: { userId: string; profileId: string },
): Promise<{ revisionId: string; payload: BrandProfilePayload } | null> {
  const profile = await tx.brandProfile.findFirst({
    where: { id: input.profileId, userId: input.userId, archivedAt: null },
    select: { id: true, activeRevisionNumber: true },
  });
  if (!profile) throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบแบรนด์นี้");
  if (profile.activeRevisionNumber <= 0) return null;

  const availability = await reconcileBrandProfileAvailabilityForPlanInTransaction(tx, input.userId);
  if (availability.selectionRequired) {
    throw new BrandProfileLibraryError(
      "PREFERRED_REQUIRED",
      `กรุณาเลือก ${availability.cap} แบรนด์ที่จะใช้กับงานใหม่ก่อน`,
    );
  }
  if (availability.frozenProfileIds.includes(profile.id)) {
    throw new BrandProfileLibraryError("FROZEN", "แบรนด์นี้อยู่ในโหมดอ่านอย่างเดียวตามแผนปัจจุบัน");
  }
  const revision = await tx.brandProfileRevision.findUnique({
    where: {
      brandProfileId_version: {
        brandProfileId: profile.id,
        version: profile.activeRevisionNumber,
      },
    },
    select: { id: true, payloadJson: true, visualRecipeJson: true },
  });
  if (!revision) throw new BrandProfileLibraryError("NO_REVISION", "แบรนด์นี้ยังไม่มีเวอร์ชันที่ใช้งานได้");
  const visualRecipe = parseRevision(revision.visualRecipeJson);
  if (!visualRecipe) {
    throw new BrandProfileLibraryError("NO_REVISION", "ข้อมูลแนวภาพของแบรนด์นี้อ่านไม่ได้");
  }
  if (!isActiveVisualFormatId(visualRecipe.visualFormatId)) {
    throw new BrandProfileLibraryError(
      "FROZEN",
      "แบรนด์นี้ใช้รูปแบบภาพรุ่นเดิมและใช้ได้เฉพาะโปรเจกต์ที่ยึดไว้แล้ว",
    );
  }
  return { revisionId: revision.id, payload: parsedStoredPayload(revision.payloadJson) };
}

/**
 * Read-only fast path for resolving a Brand Profile's active immutable Revision
 * on Hero Script generation routes (`/api/scripts/*`).
 *
 * Like `getBrandProfileAvailabilityState`, the steady state (published profiles
 * within the user's plan cap and none frozen) needs no database writes, so we
 * answer it from plain reads without acquiring SQLite's single writer lock
 * (`BEGIN IMMEDIATE`) on every script/hook/idea/regen request (HERO-10).
 *
 * When reconciliation is actually needed (a plan downgrade over cap, or a
 * frozen profile that an upgrade should thaw), it falls back to the
 * transactional path wrapped in `withTransientDbRetry`.
 */
export async function resolveBrandProfileRevisionForRead(input: {
  userId: string;
  profileId: string;
}): Promise<{ revisionId: string; payload: BrandProfilePayload } | null> {
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { plan: true },
  });
  if (!user) throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบบัญชีนี้");
  const profiles = await prisma.brandProfile.findMany({
    where: activeBrandProfileWhere(input.userId),
    orderBy: ACTIVE_BRAND_PROFILE_ORDER,
    select: { id: true, activeRevisionNumber: true, frozenAt: true },
  });
  const cap = limitsForPlan(user.plan).brandProfiles;
  const withinCap = !Number.isFinite(cap) || profiles.length <= cap;
  if (withinCap && !profiles.some((profile) => profile.frozenAt)) {
    const profile = profiles.find((candidate) => candidate.id === input.profileId);
    if (!profile) {
      const row = await prisma.brandProfile.findFirst({
        where: { id: input.profileId, userId: input.userId, archivedAt: null },
        select: { id: true, activeRevisionNumber: true },
      });
      if (!row) throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบแบรนด์นี้");
      if (row.activeRevisionNumber <= 0) return null;
      // Concurrent publish between findMany and findFirst: fall through to the
      // transactional reconciliation path so cap & freeze state stay exact.
    } else {
      const revision = await prisma.brandProfileRevision.findUnique({
        where: {
          brandProfileId_version: {
            brandProfileId: profile.id,
            version: profile.activeRevisionNumber,
          },
        },
        select: { id: true, payloadJson: true, visualRecipeJson: true },
      });
      if (!revision) {
        throw new BrandProfileLibraryError("NO_REVISION", "แบรนด์นี้ยังไม่มีเวอร์ชันที่ใช้งานได้");
      }
      const visualRecipe = parseRevision(revision.visualRecipeJson);
      if (!visualRecipe) {
        throw new BrandProfileLibraryError("NO_REVISION", "ข้อมูลแนวภาพของแบรนด์นี้อ่านไม่ได้");
      }
      if (!isActiveVisualFormatId(visualRecipe.visualFormatId)) {
        throw new BrandProfileLibraryError(
          "FROZEN",
          "แบรนด์นี้ใช้รูปแบบภาพรุ่นเดิมและใช้ได้เฉพาะโปรเจกต์ที่ยึดไว้แล้ว",
        );
      }
      return { revisionId: revision.id, payload: parsedStoredPayload(revision.payloadJson) };
    }
  }

  return withTransientDbRetry(
    () =>
      prisma.$transaction((tx) =>
        resolveBrandProfileRevisionForNewProjectInTransaction(tx, input),
      ),
    { label: "resolveBrandProfileRevisionForRead" },
  );
}

export type McpActiveBrandProfileSummary = { brandProfileId: string; name: string };

/** "Active" for the MCP subtitle-style read (T4): published (revision > 0), not
 *  archived, not frozen — the same three conditions
 *  `resolveBrandProfileRevisionForNewProjectInTransaction` checks (profile lookup +
 *  `activeRevisionNumber <= 0` + the frozen-set membership), without its plan-cap
 *  reconciliation side effects: reading a subtitle default never needs to gate on
 *  seat availability, and must never throw PREFERRED_REQUIRED/FROZEN for a tool call
 *  that only wants to know which brands are selectable right now. */
function activeMcpBrandProfileWhere(userId: string): Prisma.BrandProfileWhereInput {
  return { userId, activeRevisionNumber: { gt: 0 }, archivedAt: null, frozenAt: null };
}

/** The caller's own active brands, for `get_video_options.subtitle.brands` and the
 *  single-brand auto-pick / multi-brand warning in `create_video_job`. */
export async function listActiveBrandProfilesForMcp(userId: string): Promise<McpActiveBrandProfileSummary[]> {
  const profiles = await prisma.brandProfile.findMany({
    where: activeMcpBrandProfileWhere(userId),
    orderBy: ACTIVE_BRAND_PROFILE_ORDER,
    select: { id: true, name: true },
  });
  return profiles.map((profile) => ({ brandProfileId: profile.id, name: profile.name }));
}

export type McpBrandProfileVisualSummary = {
  visualFormatId: string;
  treatmentPolicy: "adaptive" | "locked";
  lockedTreatmentPresetId: string | null;
  stylePackId: string | null;
  defaultBrollSource?: BrandDefaultBrollSource;
  palette: string[];
  personality?: string;
  motionThemeId?: string | null;
  motionMascot?: string | null;
};

export type McpBrandProfileDetail = {
  id: string;
  name: string;
  niche: string;
  audience: string;
  tone: string;
  ctaStyle: string;
  language: string;
  stylePackId: string | null;
  visualSummary: McpBrandProfileVisualSummary | null;
};

/** Owner-scoped active/published Brand Profiles with full writing + visual defaults for `list_brand_profiles`. */
export async function listActiveBrandProfilesDetailedForMcp(userId: string): Promise<McpBrandProfileDetail[]> {
  const profiles = await prisma.brandProfile.findMany({
    where: activeMcpBrandProfileWhere(userId),
    orderBy: ACTIVE_BRAND_PROFILE_ORDER,
    select: {
      id: true,
      name: true,
      niche: true,
      audience: true,
      tone: true,
      ctaStyle: true,
      activeRevisionNumber: true,
    },
  });
  if (profiles.length === 0) return [];

  const revisions = await prisma.brandProfileRevision.findMany({
    where: {
      OR: profiles.map((profile) => ({
        brandProfileId: profile.id,
        version: profile.activeRevisionNumber,
      })),
    },
    select: { brandProfileId: true, version: true, payloadJson: true },
  });
  const revisionByKey = new Map(
    revisions.map((revision) => [`${revision.brandProfileId}:${revision.version}`, revision.payloadJson]),
  );

  return profiles.map((profile) => {
    const rawPayload = revisionByKey.get(`${profile.id}:${profile.activeRevisionNumber}`);
    if (rawPayload) {
      try {
        const parsed = storedBrandProfilePayloadSchema.safeParse(JSON.parse(rawPayload));
        if (parsed.success) {
          const { data } = parsed;
          const stylePackId = data.visual.stylePackId ?? null;
          const rawConfig = data.subtitle.config ?? {};
          const motionThemeId = isMotionThemeId(data.visual.motionThemeId)
            ? data.visual.motionThemeId
            : isMotionThemeId(rawConfig.motionThemeId)
              ? rawConfig.motionThemeId
              : null;
          const motionMascot = isMotionMascotId(data.visual.motionMascot)
            ? data.visual.motionMascot
            : isMotionMascotId(rawConfig.motionMascot)
              ? rawConfig.motionMascot
              : null;
          return {
            id: profile.id,
            name: data.name || profile.name,
            niche: data.niche,
            audience: data.audience,
            tone: data.script.tone,
            ctaStyle: data.script.ctaStyle || profile.ctaStyle || "follow",
            language: data.script.language || "th",
            stylePackId,
            visualSummary: {
              visualFormatId: data.visual.primaryVisualFormatId,
              treatmentPolicy: data.visual.treatmentPolicy,
              lockedTreatmentPresetId: data.visual.lockedTreatmentPresetId ?? null,
              stylePackId,
              ...(data.visual.defaultBrollSource ? { defaultBrollSource: data.visual.defaultBrollSource } : {}),
              palette: [...data.visual.palette],
              ...(data.visual.personality ? { personality: data.visual.personality } : {}),
              ...(motionThemeId ? { motionThemeId } : {}),
              ...(motionMascot ? { motionMascot } : {}),
            },
          };
        }
      } catch {
        // Fall back to the top-level BrandProfile row below when stored JSON is unreadable.
      }
    }
    return {
      id: profile.id,
      name: profile.name,
      niche: profile.niche,
      audience: profile.audience,
      tone: profile.tone,
      ctaStyle: profile.ctaStyle || "follow",
      language: "th",
      stylePackId: null,
      visualSummary: null,
    };
  });
}

export type McpBrandSubtitleLookup =
  | {
      found: true;
      style: SubtitleStylePresetConfig | null;
      motionThemeId?: string | null;
      motionMascot?: string | null;
      palette?: string[];
      stylePackId?: ActiveStylePackId | null;
      defaultBrollSource?: BrandDefaultBrollSource;
      voice?: {
        provider: string;
        voiceId: string | null;
        geminiVoiceStyle?: string | null;
        ttsSpeed?: number | null;
      };
      videoDefaults?: BrandVideoDefaults;
      logoOverlay?: LogoOverlayConfig | null;
    }
  | { found: false };

/** Owner-checked read of one active Brand Profile's reusable Brand Kit defaults
 * for MCP create/quote. A foreign id and an inactive one (not found, unpublished,
 * archived or frozen) both come back `{ found: false }` — indistinguishable, so
 * the caller can never learn whether a brandProfileId exists from the error alone. */
export async function resolveMcpBrandSubtitleStyle(
  userId: string,
  brandProfileId: string,
): Promise<McpBrandSubtitleLookup> {
  const profile = await prisma.brandProfile.findFirst({
    where: { id: brandProfileId, ...activeMcpBrandProfileWhere(userId) },
    select: { id: true, activeRevisionNumber: true },
  });
  if (!profile) return { found: false };
  const revision = await prisma.brandProfileRevision.findUnique({
    where: { brandProfileId_version: { brandProfileId: profile.id, version: profile.activeRevisionNumber } },
    select: { payloadJson: true },
  });
  if (!revision) return { found: true, style: null };
  try {
    const parsed = storedBrandProfilePayloadSchema.safeParse(JSON.parse(revision.payloadJson));
    if (!parsed.success) return { found: true, style: null };
    const rawConfig = parsed.data.subtitle.config ?? {};
    const rawMotionTheme = isMotionThemeId(parsed.data.visual.motionThemeId)
      ? parsed.data.visual.motionThemeId
      : isMotionThemeId(rawConfig.motionThemeId)
        ? rawConfig.motionThemeId
        : null;
    const defaultBrollSource = parsed.data.visual.defaultBrollSource;
    const motionThemeId = defaultBrollSource === "motion"
      ? (rawMotionTheme ?? "apple-bento-glass")
      : defaultBrollSource
        ? null
        : rawMotionTheme;
    const motionMascot = isMotionMascotId(parsed.data.visual.motionMascot)
      ? parsed.data.visual.motionMascot
      : isMotionMascotId(rawConfig.motionMascot)
        ? rawConfig.motionMascot
        : null;
    const palette = Array.isArray(parsed.data.visual?.palette) ? [...parsed.data.visual.palette] : [];
    const stylePackId = parsed.data.visual.stylePackId && isActiveStylePackId(parsed.data.visual.stylePackId)
      ? parsed.data.visual.stylePackId
      : null;
    let logoOverlay: LogoOverlayConfig | null = null;
    const normalizedLogo = normalizeLogoOverlayConfig(parsed.data.brandMark);
    if (normalizedLogo?.enabled && normalizedLogo.assetId) {
      const ownedAsset = await prisma.brandAsset.findFirst({
        where: { id: normalizedLogo.assetId, userId, retiredAt: null },
        select: { id: true },
      });
      if (ownedAsset) logoOverlay = normalizedLogo;
    }
    return {
      found: true,
      style: normalizeSubtitleStylePresetConfig(rawConfig),
      ...(motionThemeId ? { motionThemeId } : {}),
      ...(motionMascot ? { motionMascot } : {}),
      ...(palette.length > 0 ? { palette } : {}),
      ...(stylePackId ? { stylePackId } : {}),
      ...(defaultBrollSource ? { defaultBrollSource } : {}),
      voice: {
        provider: parsed.data.voice.provider,
        voiceId: parsed.data.voice.voiceId,
        ...(parsed.data.voice.geminiVoiceStyle ? { geminiVoiceStyle: parsed.data.voice.geminiVoiceStyle } : {}),
        ...(parsed.data.voice.ttsSpeed != null ? { ttsSpeed: parsed.data.voice.ttsSpeed } : {}),
      },
      ...(parsed.data.videoDefaults ? { videoDefaults: parsed.data.videoDefaults } : {}),
      ...(logoOverlay ? { logoOverlay } : {}),
    };
  } catch {
    return { found: true, style: null };
  }
}

async function assertBrandProfileWritableInTransaction(
  tx: Prisma.TransactionClient,
  input: { userId: string; profileId: string },
): Promise<BrandProfileAvailabilityState> {
  const state = await reconcileBrandProfileAvailabilityForPlanInTransaction(tx, input.userId);
  if (state.selectionRequired) {
    throw new BrandProfileLibraryError(
      "PREFERRED_REQUIRED",
      `กรุณาเลือก ${state.cap} แบรนด์ที่จะใช้กับงานใหม่ก่อนแก้ไข`,
    );
  }
  if (state.frozenProfileIds.includes(input.profileId)) {
    throw new BrandProfileLibraryError("FROZEN", "แบรนด์นี้อยู่ในโหมดอ่านอย่างเดียวตามแผนปัจจุบัน");
  }
  return state;
}

/** Confirm a profile into the Brand Library and publish revision 1 atomically.
 * Draft-only Project Looks never call this method and therefore never consume
 * the plan's Brand Profile cap. */
export async function createBrandProfileFromPayload(input: {
  userId: string;
  payload: BrandProfilePayload;
  source?: "manual" | "project-look";
}) {
  const payload = parsedPayload(input.payload);
  return prisma.$transaction((tx) => createBrandProfileFromPayloadInTransaction(tx, {
    ...input,
    payload,
  }));
}

export async function createBrandProfileFromPayloadInTransaction(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    payload: BrandProfilePayload;
    source?: "manual" | "project-look";
    sourceVideoJobId?: string;
    sourcePreflightId?: string;
    visualRecipeOverride?: ReturnType<typeof completedJobPromotionRecipe>;
  },
) {
    const payload = input.payload;
    const user = await tx.user.findUnique({ where: { id: input.userId }, select: { plan: true } });
    if (!user) throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบบัญชีนี้");
    const cap = limitsForPlan(user.plan).brandProfiles;
    const count = await tx.brandProfile.count({
      where: { userId: input.userId, activeRevisionNumber: { gt: 0 }, archivedAt: null },
    });
    if (Number.isFinite(cap) && count >= cap) {
      throw new BrandProfileLibraryError("PREFERRED_REQUIRED", `แผนนี้บันทึกแบรนด์ได้ ${cap} แบรนด์`);
    }
    const profile = await tx.brandProfile.create({
      data: {
        userId: input.userId,
        name: payload.name,
        niche: payload.niche,
        audience: payload.audience,
        tone: payload.script.tone,
        bannedWords: JSON.stringify(payload.script.bannedWords),
        ctaStyle: payload.script.ctaStyle,
        language: payload.script.language,
        analysisNotes: payload.script.analysisNotes ?? null,
        sampleText: payload.script.sampleText ?? null,
        activeRevisionNumber: 1,
        draft: {
          create: {
            baseRevisionNumber: 1,
            payloadJson: JSON.stringify(payload),
          },
        },
      },
    });
    const revision = await tx.brandProfileRevision.create({
      data: {
        brandProfileId: profile.id,
        sourceVideoJobId: input.sourceVideoJobId,
        sourcePreflightId: input.sourcePreflightId,
        version: 1,
        payloadJson: JSON.stringify(payload),
        visualRecipeJson: JSON.stringify(input.visualRecipeOverride ?? revisionRecipe(payload)),
        source: input.source ?? "manual",
      },
    });
    return { profile, revision };
}

async function projectLookPromotionReplay(input: {
  userId: string;
  projectId: string;
  videoJobId?: string;
  preflightId?: string;
  payloadJson: string;
}) {
  const identities = [
    ...(input.videoJobId ? [{ sourceVideoJobId: input.videoJobId }] : []),
    ...(input.preflightId ? [{ sourcePreflightId: input.preflightId }] : []),
  ];
  if (identities.length === 0) return null;
  const revision = await prisma.brandProfileRevision.findFirst({
    where: { OR: identities },
    include: { brandProfile: true },
  });
  if (!revision || revision.brandProfile.userId !== input.userId) return null;
  if (revision.payloadJson !== input.payloadJson) {
    throw new BrandProfileLibraryError(
      "REVISION_CONFLICT",
      "คลิปนี้ถูกบันทึกเป็นแบรนด์ด้วยข้อมูลอีกเวอร์ชันแล้ว",
    );
  }
  const project = await prisma.editorProject.findFirst({
    where: { id: input.projectId, userId: input.userId },
    select: { id: true, brandProfileRevisionId: true },
  });
  if (!project || project.brandProfileRevisionId !== revision.id) {
    throw new BrandProfileLibraryError(
      "REVISION_CONFLICT",
      "โปรเจกต์นี้เปลี่ยนแนวภาพรุ่นที่ใช้อยู่หลังจากบันทึกคลิปแล้ว",
    );
  }
  return {
    profile: revision.brandProfile,
    revision,
    project,
    preflightId: revision.sourcePreflightId,
    replayed: true as const,
  };
}

/** The Style Pack the look being promoted is currently promising, read from
 * the same immutable snapshot the promotion will copy: a rendered clip's own
 * pinned context, otherwise the project's saved look.
 *
 * Promotion is deliberately server-resolved. The /brands form seeds itself
 * from the clip and can be edited before "save as brand", so a body that
 * simply forgot (or dropped) the pack would otherwise publish a Revision whose
 * recipe has no pack — the render would then search with no Stock Mood while
 * the creator believes they saved the look they were watching.
 *
 * A pack the catalog has since demoted (ADR 0058) is skipped rather than
 * applied: the creator-write boundary refuses a non-active pack for a NEW
 * Revision, and failing the whole promotion over a catalog decision the
 * creator never made would be worse than promoting the same look unlinked. */
async function promotedLookStylePackId(input: {
  userId: string;
  projectId: string;
  videoJobId?: string;
}): Promise<StylePackId | null> {
  let packId: StylePackId | null = null;
  if (input.videoJobId) {
    // A rendered clip already froze its whole look, pack included.
    const job = await prisma.videoJob.findFirst({
      where: { id: input.videoJobId, userId: input.userId, projectId: input.projectId },
      select: { projectVisualContextJson: true },
    });
    packId = parseProjectVisualContext(job?.projectVisualContextJson)?.stylePack?.id ?? null;
  } else {
    // Same precedence as every other reader: this clip's own look first, the
    // Brand it is pinned to second (`resolveProjectVisualContextFromSnapshots`).
    const project = await prisma.editorProject.findFirst({
      where: { id: input.projectId, userId: input.userId },
      select: {
        projectLookJson: true,
        brandProfileRevision: { select: { visualRecipeJson: true } },
      },
    });
    const look = parseProjectLook(project?.projectLookJson);
    packId = (look && "stylePack" in look ? look.stylePack?.id ?? null : null)
      ?? parseRevision(project?.brandProfileRevision?.visualRecipeJson)?.stylePack?.id
      ?? null;
  }
  if (!packId) return null;
  return stylePack(packId).status === "active" ? packId : null;
}

/** Is this body still describing the SAME look the pack resolved for the clip?
 *
 * This decides whether the pack is re-linked for the creator (they never had to
 * carry its id) or whether they have edited the look and must go through the
 * normal exact-promotion conflict instead. Comparing the pack-owned visual axes
 * is what tells the two apart: the /brands form seeds them straight from the
 * clip, so an untouched body matches by construction, and any edit to format,
 * palette or personality — the axes a pack owns — does not. Silently reapplying
 * the pack over an edit would throw the creator's change away without a word. */
function payloadStillWearsPack(payload: BrandProfilePayload, pack: StylePack): boolean {
  return payload.visual.primaryVisualFormatId === pack.visualFormatId
    && payload.visual.personality === pack.personality
    && payload.visual.palette.length === pack.palette.length
    && payload.visual.palette.every((color, index) => color === pack.palette[index]);
}

async function promoteProjectLookInOneTransaction(input: {
  userId: string;
  projectId: string;
  videoJobId?: string;
  preflightId?: string;
  payload: BrandProfilePayload;
  admission: PinAdmission;
}) {
  const submitted = parsedPayload(input.payload);
  const promotedPackId = await promotedLookStylePackId(input);
  const promotedPack = promotedPackId ? stylePack(promotedPackId) : null;
  // Re-parsed so the pack's own palette is canonicalised exactly like a
  // creator-typed one: `payloadJson` is this promotion's replay key, so the
  // same request must always serialise to the same bytes.
  const payload = promotedPack && payloadStillWearsPack(submitted, promotedPack)
    ? parsedPayload(applyStylePackToPayload(submitted, promotedPack))
    : submitted;
  const payloadJson = JSON.stringify(payload);
  const existing = await projectLookPromotionReplay({ ...input, payloadJson });
  if (existing) return existing;

  try {
    return await prisma.$transaction(async (tx) => {
      const job = input.videoJobId
        ? await tx.videoJob.findFirst({
            where: {
              id: input.videoJobId,
              userId: input.userId,
              projectId: input.projectId,
              status: "done",
              contentPreflightId: { not: null },
              projectVisualContextJson: { not: null },
            },
            select: { id: true, contentPreflightId: true, projectVisualContextJson: true },
          })
        : null;
      if (input.videoJobId && !job?.contentPreflightId) {
          throw new BrandProfileLibraryError(
            "NOT_FOUND",
            "ไม่พบคลิปที่สร้างเสร็จพร้อมแนวภาพสำหรับบันทึกเป็นแบรนด์",
          );
      }
      const { starterAllowanceStatusInTransaction } = await import("@/lib/starter-ai-image-allowance.server");
      const starterAllowance = await starterAllowanceStatusInTransaction(tx, input.userId);
      if (starterAllowance.eligible) {
        if (!job) {
          throw new BrandProfileLibraryError(
            "RESULT_REQUIRED",
            "สร้างคลิปให้เสร็จก่อน แล้วจึงบันทึกแนวภาพจากผลงานจริงเป็นแบรนด์ได้",
          );
        }
        const deliveredImageCount = await tx.aiGenerationJob.count({
          where: {
            userId: input.userId,
            kind: "image",
            status: "completed",
            chargeState: "settled",
            outputUrl: { not: null },
            idempotencyKey: { startsWith: `video:${job.id}:` },
          },
        });
        if (deliveredImageCount === 0) {
          throw new BrandProfileLibraryError(
            "RESULT_REQUIRED",
            "คลิปนี้ยังไม่มีภาพ AI ที่สร้างสำเร็จ กรุณาสร้างคลิปที่มีภาพ AI ก่อนบันทึกเป็นแบรนด์",
          );
        }
      }
      if (job?.contentPreflightId && input.preflightId && job.contentPreflightId !== input.preflightId) {
        throw new BrandProfileLibraryError(
          "REVISION_CONFLICT",
          "ข้อมูลฉากไม่ตรงกับคลิปที่เลือกบันทึกเป็นแบรนด์",
        );
      }
      const completedContext = job
        ? parseProjectVisualContext(job.projectVisualContextJson)
        : null;
      if (job && !completedContext) {
        throw new BrandProfileLibraryError(
          "REVISION_CONFLICT",
          "ข้อมูลแนวภาพของคลิปนี้ไม่สมบูรณ์ จึงไม่สามารถบันทึกเป็นแบรนด์ได้",
        );
      }
      const resolvedPreflightId = job?.contentPreflightId ?? input.preflightId;
      if (!resolvedPreflightId) {
        throw new BrandProfileLibraryError("NOT_FOUND", "กรุณาระบุข้อมูลฉากที่ต้องการบันทึก");
      }
      const preflight = await tx.contentPreflight.findFirst({
        where: {
          id: resolvedPreflightId,
          userId: input.userId,
          projectId: input.projectId,
        },
        select: {
          id: true,
          suggestedVisualFormatId: true,
          suggestedTreatmentJson: true,
        },
      });
      if (!preflight) {
        throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบข้อมูลฉากของคลิปนี้");
      }
      const projectSnapshot = await tx.editorProject.findFirst({
        where: { id: input.projectId, userId: input.userId },
        select: {
          projectLookJson: true,
          brandProfileRevision: { select: { visualRecipeJson: true } },
        },
      });
      if (!projectSnapshot) {
        throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบโปรเจกต์นี้");
      }
      const promotionContext = completedContext ?? resolveProjectVisualContextFromSnapshots({
        projectLookJson: projectSnapshot.projectLookJson,
        brandProfileRevisionRecipeJson: projectSnapshot.brandProfileRevision?.visualRecipeJson,
        suggested: {
          visualFormatId: preflight.suggestedVisualFormatId as VisualFormatId,
          treatment: treatmentFromPreflight(preflight.suggestedTreatmentJson),
        },
      });
      // A zero-friction Project Look promotion is intentionally exact. Visual
      // edits must go through the normal look-change confirmation instead of
      // relabelling retained assets under a different Brand identity.
      const visualRecipeOverride = completedJobPromotionRecipe(payload, promotionContext);

      const created = await createBrandProfileFromPayloadInTransaction(tx, {
        userId: input.userId,
        payload,
        source: "project-look",
        sourceVideoJobId: job?.id,
        sourcePreflightId: preflight.id,
        visualRecipeOverride,
      });
      const pinned = await pinProjectBrandRevisionInTransaction(tx, {
        userId: input.userId,
        projectId: input.projectId,
        profileId: created.profile.id,
        revisionId: created.revision.id,
        admission: input.admission,
      });
      return {
        ...created,
        project: pinned.project,
        preflightId: preflight.id,
        replayed: false as const,
      };
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      const replay = await projectLookPromotionReplay({ ...input, payloadJson });
      if (replay) return replay;
    }
    throw error;
  }
}

/** Promote the exact completed preview into a Brand Profile and pin its first
 * immutable Revision in one transaction. The job and preflight identities are
 * durable replay keys, so an ambiguous HTTP response cannot consume a second
 * profile slot or leave an unpinned library row. */
export async function promoteCompletedVideoJobToBrandProfile(input: {
  userId: string;
  projectId: string;
  videoJobId: string;
  preflightId?: string;
  payload: BrandProfilePayload;
  admission: PinAdmission;
}) {
  return promoteProjectLookInOneTransaction(input);
}

/** The same atomic promotion is available from Step 2 before rendering. The
 * immutable Content Preflight is its retry identity and pins the new Revision
 * to the originating project in the same transaction. */
export async function promoteProjectLookToBrandProfile(input: {
  userId: string;
  projectId: string;
  preflightId: string;
  payload: BrandProfilePayload;
  admission: PinAdmission;
}) {
  return promoteProjectLookInOneTransaction(input);
}

export async function saveBrandProfileDraft(input: {
  userId: string;
  profileId: string;
  payload: BrandProfilePayload;
}, transaction?: Prisma.TransactionClient) {
  const payload = parsedPayload(input.payload);
  const run = async (tx: Prisma.TransactionClient) => {
    const profile = await tx.brandProfile.findFirst({
      where: { id: input.profileId, userId: input.userId, archivedAt: null },
    });
    if (!profile) throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบแบรนด์นี้");
    await assertBrandProfileWritableInTransaction(tx, input);
    return tx.brandProfileDraft.upsert({
      where: { brandProfileId: profile.id },
      create: {
        brandProfileId: profile.id,
        baseRevisionNumber: profile.activeRevisionNumber,
        payloadJson: JSON.stringify(payload),
      },
      update: { payloadJson: JSON.stringify(payload) },
    });
  };
  return transaction ? run(transaction) : prisma.$transaction(run);
}

export async function publishBrandProfileDraft(input: {
  userId: string;
  profileId: string;
  source?: "manual" | "project-look";
}, transaction?: Prisma.TransactionClient) {
  const run = async (tx: Prisma.TransactionClient) => {
    const profile = await tx.brandProfile.findFirst({
      where: { id: input.profileId, userId: input.userId, archivedAt: null },
      include: { draft: true },
    });
    if (!profile) throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบแบรนด์นี้");
    await assertBrandProfileWritableInTransaction(tx, input);
    if (!profile.draft) throw new BrandProfileLibraryError("INVALID_DRAFT", "ยังไม่มีร่างแบรนด์ให้เผยแพร่");
    if (profile.draft.baseRevisionNumber !== profile.activeRevisionNumber) {
      throw new BrandProfileLibraryError(
        "REVISION_CONFLICT",
        "แบรนด์มีเวอร์ชันใหม่กว่าแล้ว กรุณาเปิดร่างล่าสุดก่อนบันทึก",
      );
    }

    // The draft is a PERSISTED row, not creator input: a draft saved before the
    // shared creator-write caps landed (or through the legacy write path) must
    // still publish. saveBrandProfileDraft keeps the tighter write caps, so no
    // NEW creator write can widen a field through here.
    const payload = parsedStoredPayload(profile.draft.payloadJson);
    const version = profile.activeRevisionNumber + 1;
    const revision = await tx.brandProfileRevision.create({
      data: {
        brandProfileId: profile.id,
        version,
        payloadJson: JSON.stringify(payload),
        visualRecipeJson: JSON.stringify(revisionRecipe(payload)),
        source: input.source ?? "manual",
      },
    });
    await tx.brandProfile.update({
      where: { id: profile.id },
      data: {
        name: payload.name,
        niche: payload.niche,
        audience: payload.audience,
        tone: payload.script.tone,
        bannedWords: JSON.stringify(payload.script.bannedWords),
        ctaStyle: payload.script.ctaStyle,
        language: payload.script.language,
        analysisNotes: payload.script.analysisNotes ?? null,
        sampleText: payload.script.sampleText ?? null,
        activeRevisionNumber: version,
      },
    });
    await tx.brandProfileDraft.update({
      where: { id: profile.draft.id },
      data: { baseRevisionNumber: version },
    });
    return revision;
  };
  return transaction ? run(transaction) : prisma.$transaction(run);
}

type ProjectBrandRevisionInput = {
  userId: string;
  projectId: string;
  profileId: string;
  revisionId?: string;
  /** The owner's AI-image decision at pin time (#430). Creator routes pass
   * `pinAdmissionFromDecision(auth.access)`; a writer outside the image guard
   * resolves the owner's own decision. `null` still pins the look — it only
   * withholds the managed-image grandfather clause. */
  admission: PinAdmission;
  /** Pin the look only, and leave the project draft as the creator's page last saved it. For a pin
   * the creator did not ask for: their open page cannot know of it, so writing the brand's defaults
   * would replace choices they made and turn their next save into a second version of the project. */
  keepDraft?: boolean;
};

async function pinProjectBrandRevisionInTransaction(
  tx: Prisma.TransactionClient,
  input: ProjectBrandRevisionInput,
) {
  const [project, profile] = await Promise.all([
      tx.editorProject.findFirst({
        where: { id: input.projectId, userId: input.userId },
        include: { brandProfileRevision: { select: { brandProfileId: true } } },
      }),
      tx.brandProfile.findFirst({ where: { id: input.profileId, userId: input.userId, archivedAt: null } }),
  ]);
  if (!project || !profile) {
    throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบโปรเจกต์หรือแบรนด์นี้");
  }
  const availability = await reconcileBrandProfileAvailabilityForPlanInTransaction(tx, input.userId);
  const alreadyUsesProfile = project.brandProfileRevision?.brandProfileId === profile.id;
  if (availability.selectionRequired && !alreadyUsesProfile) {
    throw new BrandProfileLibraryError(
      "PREFERRED_REQUIRED",
      `กรุณาเลือก ${availability.cap} แบรนด์ที่จะใช้กับงานใหม่ก่อน`,
    );
  }
  const revision = input.revisionId
    ? await tx.brandProfileRevision.findFirst({
        where: { id: input.revisionId, brandProfileId: profile.id },
      })
    : await tx.brandProfileRevision.findUnique({
        where: {
          brandProfileId_version: {
            brandProfileId: profile.id,
            version: profile.activeRevisionNumber,
          },
        },
      });
  if (!revision) throw new BrandProfileLibraryError("NO_REVISION", "แบรนด์นี้ยังไม่มีเวอร์ชันที่ใช้งานได้");
  const effectivelyFrozen = availability.selectionRequired
    || availability.frozenProfileIds.includes(profile.id);
  if (effectivelyFrozen) {
    if (!alreadyUsesProfile || project.brandProfileRevisionId !== revision.id) {
      throw new BrandProfileLibraryError("FROZEN", "แบรนด์นี้เป็นแบบอ่านอย่างเดียวตามแผนปัจจุบัน");
    }
    return { project, revision };
  }
  const revisionPayload = parsedStoredPayload(revision.payloadJson);
  const visualRecipe = parseRevision(revision.visualRecipeJson);
  if (!visualRecipe) {
    throw new BrandProfileLibraryError("NO_REVISION", "ข้อมูลแนวภาพของแบรนด์นี้อ่านไม่ได้");
  }
  if (!isActiveVisualFormatId(visualRecipe.visualFormatId)) {
    if (project.brandProfileRevisionId !== revision.id) {
      throw new BrandProfileLibraryError(
        "FROZEN",
        "แบรนด์นี้ใช้รูปแบบภาพรุ่นเดิมและใช้ได้เฉพาะโปรเจกต์ที่ยึดไว้แล้ว",
      );
    }
    return { project, revision };
  }
  const lockedTreatmentPin = visualRecipe.treatmentPolicy === "locked"
    ? visualRecipe.lockedTreatmentPin
    : null;
  const draftFields = input.keepDraft ? {} : {
    draftJson: JSON.stringify(applyBrandRevisionDefaultsToProjectDraft({
      draft: projectDraftRecord(project.draftJson),
      payload: revisionPayload,
    })),
    draftRevision: { increment: 1 },
  };
  const updated = await tx.editorProject.update({
    where: { id: project.id },
    data: {
      brandProfileRevisionId: revision.id,
      projectLookJson: null,
      projectLookUpdatedAt: new Date(),
      treatmentPresetId: lockedTreatmentPin?.presetId ?? null,
      treatmentPresetVersion: lockedTreatmentPin?.version ?? null,
      treatmentPinSource: lockedTreatmentPin?.source ?? null,
      treatmentPinnedAt: lockedTreatmentPin ? new Date() : null,
      ...draftFields,
      // The pin and the image decision behind it commit together (#430). This
      // also RE-stamps: an owner who lost image access cannot keep an older
      // admission alive by pinning a new revision over it.
      ...brandVisualPinAdmissionFields(input.admission),
    },
  });
  await tx.brandProfile.update({ where: { id: profile.id }, data: { lastUsedAt: new Date() } });
  return { project: updated, revision };
}

/** Explicitly pin/adopt one immutable revision. Calling this method is the
 * creator action required by ADR-0005; publishing alone never moves projects. */
export async function pinProjectBrandRevision(input: ProjectBrandRevisionInput) {
  return prisma.$transaction((tx) => pinProjectBrandRevisionInTransaction(tx, input));
}

/** Creator-facing revision mutation. The immutable Revision pin and exact
 * preflight asset policy are one transaction, preventing a selected brand from
 * committing without its regenerate-all invalidation (or vice versa). */
export async function applyProjectBrandRevision(input: ProjectBrandRevisionInput & {
  preflightId?: string;
  applyMode?: "regenerate-all";
}) {
  return prisma.$transaction(async (tx) => {
    const preflight = await tx.contentPreflight.findFirst({
      where: {
        userId: input.userId,
        projectId: input.projectId,
        ...(input.preflightId ? { id: input.preflightId } : {}),
      },
      orderBy: input.preflightId ? undefined : { createdAt: "desc" },
      include: { visualBeats: { select: { existingAssetUrl: true } } },
    });
    if (input.preflightId && !preflight) {
      throw new BrandProfileLibraryError("NOT_FOUND", "ไม่พบข้อมูลฉากชุดนี้");
    }
    if (!input.preflightId && preflight) {
      throw new BrandProfileLibraryError(
        "PREFLIGHT_REQUIRED",
        "กรุณาโหลดผลวิเคราะห์เนื้อหาเวอร์ชันปัจจุบันก่อนเลือกแบรนด์",
        { currentPreflightId: preflight.id },
      );
    }
    const existingImageCount = preflight?.visualBeats
      .filter((beat) => Boolean(beat.existingAssetUrl)).length ?? 0;
    if (existingImageCount > 0 && input.applyMode !== "regenerate-all") {
      throw new BrandProfileLibraryError(
        "LOOK_CHANGE_CONFIRMATION_REQUIRED",
        "การเปลี่ยนแนวภาพต้องสร้างภาพ AI เดิมใหม่ทั้งหมดหรือยกเลิก",
        { existingImageCount },
      );
    }
    const pinned = await pinProjectBrandRevisionInTransaction(tx, input);
    let acceptedGenerationIdentityKey: string | null = null;
    if (preflight) {
      const visualRecipe = parseRevision(pinned.revision.visualRecipeJson);
      if (!visualRecipe) {
        throw new BrandProfileLibraryError("NO_REVISION", "ข้อมูลแนวภาพของแบรนด์นี้อ่านไม่ได้");
      }
      let treatmentPin = visualRecipe.treatmentPolicy === "locked"
        ? visualRecipe.lockedTreatmentPin
        : null;
      if (!treatmentPin) {
        const suggestedPresetId = preflight.suggestedTreatmentPresetId as TreatmentPresetId | null;
        if (!suggestedPresetId || !TREATMENT_PRESET_IDS.includes(suggestedPresetId)) {
          throw new BrandProfileLibraryError("PREFLIGHT_REQUIRED", "ผลวิเคราะห์ยังไม่มีแนวเล่าเรื่องที่ใช้ได้");
        }
        treatmentPin = createCatalogTreatmentPin(suggestedPresetId, "adaptive");
        if (treatmentPin.version !== preflight.suggestedTreatmentPresetVersion) {
          throw new BrandProfileLibraryError("PREFLIGHT_REQUIRED", "ข้อมูลแนวเล่าเรื่องไม่ตรงกับผลวิเคราะห์ชุดนี้");
        }
      }
      const generationIdentityKey = brandVisualIdentityKey({
        visualFormatId: visualRecipe.visualFormatId,
        recipeVersion: visualRecipe.recipeVersion,
        treatment: treatmentPresetThaiLabel(treatmentPin),
        treatmentPin,
        brandVisualLanguage: visualRecipe.brandVisualLanguage ?? null,
      });
      acceptedGenerationIdentityKey = generationIdentityKey;
      await tx.projectVisualBeat.updateMany({
        where: { preflightId: preflight.id },
        data: { generationIdentityKey, status: "outdated", outdatedAt: new Date() },
      });
      await tx.editorProject.update({
        where: { id: pinned.project.id },
        data: {
          treatmentPresetId: treatmentPin.presetId,
          treatmentPresetVersion: treatmentPin.version,
          treatmentPinSource: treatmentPin.source,
          treatmentPinnedAt: new Date(),
        },
      });
    }
    return {
      ...pinned,
      preflightId: preflight?.id ?? null,
      existingImageCount,
      applyMode: input.applyMode ?? null,
      generationIdentityKey: acceptedGenerationIdentityKey,
    };
  });
}

/** Apply the current plan cap without deleting identity or history. Overflow
 * profiles become read-only; every already-pinned project keeps its revision. */
export async function reconcileBrandProfileAvailability(input: {
  userId: string;
  preferredProfileId?: string;
  preferredProfileIds?: string[];
}) {
  // Idempotent: it recomputes the same freeze/thaw from the rows as they stand,
  // so a transaction lost to SQLite write contention is safe to run again.
  return withTransientDbRetry(
    () => prisma.$transaction(async (tx) => {
      const requested = [
        ...(input.preferredProfileIds ?? []),
        ...(input.preferredProfileId ? [input.preferredProfileId] : []),
      ].filter((id, index, values) => values.indexOf(id) === index);
      const state = await reconcileBrandProfileAvailabilityForPlanInTransaction(
        tx,
        input.userId,
        requested.length ? requested : undefined,
      );
      if (state.selectionRequired) {
        throw new BrandProfileLibraryError(
          "PREFERRED_REQUIRED",
          `กรุณาเลือก ${state.cap} แบรนด์ที่จะใช้กับงานใหม่ตามแผนปัจจุบัน`,
        );
      }
      return state;
    }),
    { label: "reconcileBrandProfileAvailability" },
  );
}
