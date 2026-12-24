import { createHash } from "node:crypto";
import { EDITOR_DEFAULT_DRAFT } from "./editor-default-draft";
import { normalizeSubtitleStylePresetConfig } from "./editor-style-preset-contract";
import { BROLL_REGION_OPTIONS, BROLL_STYLE_OPTIONS } from "./broll-preferences";
import { isActiveStylePackId, MUSIC_MOODS } from "./style-pack-catalog";
import { isMotionMascotId, isMotionThemeId } from "./motion-broll-catalog";
import { isSfxMode } from "./transition-sfx";
import { isBrollTransition } from "./broll-window-style";
import { resolveGeminiVoiceId } from "./gemini-voices";
import { resolveGeminiVoiceStyle } from "./gemini-voice-styles";
import { AUTO_MIX_PROVIDER_OPTIONS } from "@/app/(dashboard)/video-editor/_components/types";
import { parseCreateTile } from "@/app/(dashboard)/video-editor/_v2/create-job-body";
import { PRESET_PROVIDERS } from "@/app/(dashboard)/video-editor/_v2/mix-presets";

type FollowUpDraft = Record<string, unknown>;

/** One new draft for each successful export. The hash is an opaque project ID, not copied draft data. */
export function followUpProjectId(userId: string, sourceId: string, exportJobId: string): string {
  return `followup_${createHash("sha256").update(JSON.stringify([userId, sourceId, exportJobId])).digest("hex").slice(0, 32)}`;
}

/** A later draft is used only after the previous follow-up was archived. */
export function archivedFollowUpProjectId(baseId: string, index: number): string {
  return `followup_${createHash("sha256").update(JSON.stringify([baseId, index])).digest("hex").slice(0, 32)}`;
}

/** Said by the old "ทำคลิปต่อ" and by Create. */
export const LOGO_NOT_COPIED = "โลโก้เดิมไม่ได้ถูกคัดลอก กรุณาเลือกโลโก้ที่ใช้งานได้ในบัญชีนี้";

export function revalidateFollowUpChoices(source: unknown, entitlement: {
  elevenlabsAllowed: boolean;
  automixAllowed: boolean;
}): { draft: FollowUpDraft; fallbacks: string[] } {
  const draft: FollowUpDraft = source && typeof source === "object" && !Array.isArray(source)
    ? { ...source as Record<string, unknown> } : {};
  const fallbacks: string[] = [];
  if (draft.voiceEngine === "elevenlabs" && (!entitlement.elevenlabsAllowed || typeof draft.voiceId !== "string" || !draft.voiceId.trim())) {
    draft.voiceEngine = "gemini";
    draft.voiceId = "";
    fallbacks.push("เสียงเดิมใช้ไม่ได้แล้ว จึงเปลี่ยนเป็นเสียง Gemini กรุณาตรวจสอบก่อนสร้างคลิป");
  }
  if (draft.brollSource === "automix" && !entitlement.automixAllowed) {
    draft.brollSource = "stock";
    draft.mixPreset = "free";
    draft.autoMixProviders = [...EDITOR_DEFAULT_DRAFT.autoMixProviders];
    fallbacks.push("แหล่งภาพเดิมใช้ซ้ำไม่ได้ จึงเริ่มด้วยภาพสต็อก กรุณาตรวจสอบก่อนสร้างคลิป");
  }
  return { draft, fallbacks };
}

/**
 * For AI-only pictures Create always writes a number: what it counted for that script, cut to what a trial had
 * left, or what the person chose. They look the same afterwards, so no next clip takes one over: it goes by its own voice.
 */
function pictureCountIsFromCreate(old: Record<string, unknown>): boolean {
  return Boolean(parseCreateTile(old.createTile)) && old.brollSource === "kie-image" && !isMotionThemeId(old.motionThemeId);
}

export function buildFollowUpDraft(source: unknown, entitlement: {
  elevenlabsAllowed: boolean;
  automixAllowed: boolean;
  systemMusicMood: unknown;
  exportSubtitleConfig?: unknown;
  exportCardLen?: unknown;
  /** The Create page's "แบบล่าสุดของฉัน": pictures that are all AI stay so, and the voice keeps its speed.
   *  The button "สร้างคลิปตอนต่อไป" does not carry either of them. */
  keepAiImagesAndSpeed?: boolean;
}): { draft: FollowUpDraft; fallbacks: string[] } {
  const old = source && typeof source === "object" && !Array.isArray(source)
    ? source as Record<string, unknown> : {};
  const draft: FollowUpDraft = {
    ...EDITOR_DEFAULT_DRAFT,
    autoMixProviders: [...EDITOR_DEFAULT_DRAFT.autoMixProviders],
    brollSource: "stock",
  };
  const fallbacks: string[] = [];
  if (old.voiceEngine === "elevenlabs") {
    if (entitlement.elevenlabsAllowed && typeof old.voiceId === "string" && old.voiceId.trim()) {
      draft.voiceEngine = "elevenlabs";
      draft.voiceId = old.voiceId.trim().slice(0, 128);
    } else fallbacks.push("เสียงเดิมใช้ไม่ได้แล้ว จึงเปลี่ยนเป็นเสียง Gemini กรุณาตรวจสอบก่อนสร้างคลิป");
  } else if (old.voiceEngine === "omnivoice") {
    fallbacks.push("เสียงเดิมใช้ไม่ได้ในคลิปใหม่ จึงเปลี่ยนเป็นเสียง Gemini กรุณาตรวจสอบก่อนสร้างคลิป");
  }
  if (typeof old.geminiVoiceName === "string") draft.geminiVoiceName = resolveGeminiVoiceId(old.geminiVoiceName);
  if (typeof old.geminiVoiceStyle === "string") draft.geminiVoiceStyle = resolveGeminiVoiceStyle(old.geminiVoiceStyle).id;

  if (isActiveStylePackId(old.templateId)) draft.templateId = old.templateId;
  else if (old.templateId) fallbacks.push("เทมเพลตเดิมไม่พร้อมใช้แล้ว กรุณาเลือกสไตล์ใหม่");
  if (isMotionThemeId(old.motionThemeId)) draft.motionThemeId = old.motionThemeId;
  if (isMotionMascotId(old.motionMascot)) draft.motionMascot = old.motionMascot;
  if (isBrollTransition(old.brollTransition)) draft.brollTransition = old.brollTransition;
  if (isSfxMode(old.sfxMode)) draft.sfxMode = old.sfxMode;
  if (BROLL_REGION_OPTIONS.some((option) => option.value === old.brollRegionPreference)) draft.brollRegionPreference = old.brollRegionPreference;
  if (BROLL_STYLE_OPTIONS.some((option) => option.value === old.brollVisualStyle)) draft.brollVisualStyle = old.brollVisualStyle;
  if (!pictureCountIsFromCreate(old) && typeof old.targetClipCount === "number" && Number.isInteger(old.targetClipCount) && old.targetClipCount >= 0 && old.targetClipCount <= 100) draft.targetClipCount = old.targetClipCount;
  if (old.brollSource === "automix" && entitlement.automixAllowed) {
    draft.brollSource = "automix";
    draft.mixPreset = old.mixPreset === "full" || old.mixPreset === "recommended" ? old.mixPreset : "recommended";
    const providers = Array.isArray(old.autoMixProviders)
      ? old.autoMixProviders.filter((value): value is string => typeof value === "string" && AUTO_MIX_PROVIDER_OPTIONS.some((option) => option.value === value))
      : [];
    draft.autoMixProviders = providers.length > 0 ? [...new Set(providers)] : [...(PRESET_PROVIDERS[draft.mixPreset as "full" | "recommended"] ?? EDITOR_DEFAULT_DRAFT.autoMixProviders)];
  } else if (entitlement.keepAiImagesAndSpeed && old.brollSource === "kie-image" && entitlement.automixAllowed) {
    draft.brollSource = "kie-image";
    draft.mixPreset = "full_ai";
  } else if (old.brollSource && old.brollSource !== "stock") {
    fallbacks.push("แหล่งภาพเดิมใช้ซ้ำไม่ได้ จึงเริ่มด้วยภาพสต็อก กรุณาตรวจสอบก่อนสร้างคลิป");
  }

  const exportSubtitle = entitlement.exportSubtitleConfig && typeof entitlement.exportSubtitleConfig === "object"
    && !Array.isArray(entitlement.exportSubtitleConfig)
    ? { ...entitlement.exportSubtitleConfig, cardLen: entitlement.exportCardLen } : null;
  const captions = normalizeSubtitleStylePresetConfig(exportSubtitle)
    ?? normalizeSubtitleStylePresetConfig(old.brandSubtitleDefault);
  if (captions) draft.brandSubtitleDefault = captions;
  else if (old.brandSubtitleDefault) fallbacks.push("รูปแบบซับเดิมไม่พร้อมใช้ กรุณาตรวจสอบการตั้งค่าซับ");
  if (typeof old.bgmVolume === "number" && Number.isFinite(old.bgmVolume)) draft.bgmVolume = Math.min(1, Math.max(0, old.bgmVolume));
  if (old.musicTrack === null) draft.musicTrack = null;
  if (old.musicTrack !== null && MUSIC_MOODS.some((mood) => mood === entitlement.systemMusicMood)) draft.musicMoodDefault = entitlement.systemMusicMood;
  if (old.musicTrack !== null && (old.musicTrack || old.backgroundMusic)) fallbacks.push(draft.musicMoodDefault
    ? "เพลงเดิมไม่ได้ถูกคัดลอก ระบบจะเลือกเพลงตามอารมณ์เดิม กรุณาตรวจสอบก่อนสร้างคลิป"
    : "เพลงเดิมไม่ได้ถูกคัดลอก กรุณาเลือกเพลงใหม่");
  if (entitlement.keepAiImagesAndSpeed && typeof old.ttsSpeed === "number" && old.ttsSpeed >= 0.85 && old.ttsSpeed <= 1.25 && old.ttsSpeed !== 1) {
    draft.ttsSpeed = old.ttsSpeed;
  }
  if (old.logoOverlay) fallbacks.push(LOGO_NOT_COPIED);
  return { draft, fallbacks };
}
