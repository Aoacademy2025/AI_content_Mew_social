"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import { BRAND_PROFILE_CAPS } from "@/lib/brand-profile-limits";
import { normalizeSubtitleStylePresetConfig } from "@/lib/editor-style-preset-contract";
import type { HeadlineHookPreset } from "@/lib/headline-hook";
import { isMotionMascotId, isMotionThemeId, type MotionMascotId, type MotionThemeId } from "@/lib/motion-broll-catalog";
import { CURRENT_LOOK } from "@/lib/look";
import { stylePack, type MusicMood } from "@/lib/style-pack-catalog";
import { resolveEffectiveBrollSource, type BRAND_SUBTITLE_QUICK_STYLES } from "./brand-kit-constants";
import type { BrandPayload, LibraryResponse, VisualProposal } from "./types";

type NicheIdea = {
  niche: string;
  why: string;
  audience: string;
  sampleTopics: [string, string];
};

const STARTER_PACK_IDS: ReadonlyArray<BrandPayload["visual"]["stylePackId"]> = [
  "shop-review",
  "ai-tech-doc",
  "true-crime",
  "comic-story",
  "listicle-fast",
  "life-drama",
];

export const BRAND_MARK_POSITIONS: ReadonlyArray<readonly [BrandPayload["brandMark"]["position"], string]> = [
  ["top-left", "บนซ้าย"],
  ["top-right", "บนขวา"],
  ["bottom-left", "ล่างซ้าย"],
  ["bottom-right", "ล่างขวา"],
];

/** What the settings of one brand mean and how each of them changes. Both looks draw from it. */
export function useBrandWorkspace({ draft, rawDraft, setDraft, updateVisual, library, disabled, busy, proposal }: {
  /** Resolved payload (with seed fallbacks) for honest preview & defaults. */
  draft: BrandPayload;
  rawDraft?: BrandPayload;
  setDraft?: Dispatch<SetStateAction<BrandPayload>>;
  updateVisual?: <K extends keyof BrandPayload["visual"]>(key: K, value: BrandPayload["visual"][K]) => void;
  library: LibraryResponse;
  disabled: boolean;
  busy: string | null;
  proposal: VisualProposal | null;
}) {
  const editable = rawDraft ?? draft;
  const [showAllPacks, setShowAllPacks] = useState(false);

  // Tab 4 Script DNA interactive helpers (Analyze + Niche Drilldown + Banned Words)
  const [analyzeInput, setAnalyzeInput] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeMessage, setAnalyzeMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [nicheIdeas, setNicheIdeas] = useState<NicheIdea[]>([]);
  const [drillingNiches, setDrillingNiches] = useState(false);
  const [nicheError, setNicheError] = useState<string | null>(null);
  const [bannedWordInput, setBannedWordInput] = useState("");

  const selectedPack = library.stylePacks.find((item) => item.id === draft.visual.stylePackId) ?? null;
  const fullSelectedPack = selectedPack ? stylePack(selectedPack.id) : null;
  const [lastPack, setLastPack] = useState(selectedPack);
  if (selectedPack && selectedPack.id !== lastPack?.id) setLastPack(selectedPack);
  const basePack = selectedPack ?? lastPack;

  const effectiveSource = resolveEffectiveBrollSource(draft.visual, draft.subtitle.config);
  const isMotionMode = effectiveSource === "motion";
  const activeMotionTheme: MotionThemeId = isMotionThemeId(draft.visual.motionThemeId)
    ? draft.visual.motionThemeId
    : isMotionThemeId(draft.subtitle.config?.motionThemeId)
      ? draft.subtitle.config.motionThemeId
      : "apple-bento-glass";
  const activeMotionMascot: MotionMascotId = isMotionMascotId(draft.visual.motionMascot)
    ? draft.visual.motionMascot
    : isMotionMascotId(draft.subtitle.config?.motionMascot)
      ? draft.subtitle.config.motionMascot
      : "stickman-scarf";

  const visiblePacks = showAllPacks
    ? library.stylePacks
    : [
        ...STARTER_PACK_IDS
          .map((id) => library.stylePacks.find((item) => item.id === id))
          .filter((item): item is NonNullable<typeof item> => Boolean(item)),
        ...library.stylePacks.filter(
          (item) => item.id === selectedPack?.id && !STARTER_PACK_IDS.includes(item.id),
        ),
      ];

  const subtitleConfig = normalizeSubtitleStylePresetConfig(draft.subtitle.config)
    ?? fullSelectedPack?.subtitle
    ?? stylePack("life-drama").subtitle;
  const headlineEnabled = draft.videoDefaults?.headlineHookEnabled ?? Boolean(fullSelectedPack?.headlineHookPreset);
  const headlinePreset: HeadlineHookPreset = draft.videoDefaults?.headlineHookPreset
    ?? fullSelectedPack?.headlineHookPreset
    ?? "viral";
  const activeMusicMood: MusicMood | null = draft.videoDefaults?.musicMood ?? fullSelectedPack?.musicMood ?? null;
  const activeTtsSpeed = draft.voice.ttsSpeed ?? 1;
  const activeSfxMode = draft.videoDefaults?.sfxMode ?? (subtitleConfig.sfxMode === "subtle" ? "subtle" : "none");
  const activeBrollTransition = draft.videoDefaults?.brollTransition ?? fullSelectedPack?.brollTransition ?? "dissolve";

  function patchDraft(updater: (current: BrandPayload) => BrandPayload) {
    setDraft?.(updater);
  }

  function selectVisualMode(mode: "motion" | "stock" | "automix" | "kie-image") {
    patchDraft((current) => {
      const nextSubConfig = { ...current.subtitle.config };
      if (mode === "motion") {
        const theme: MotionThemeId = isMotionThemeId(current.visual.motionThemeId)
          ? current.visual.motionThemeId
          : isMotionThemeId(current.subtitle.config?.motionThemeId)
            ? current.subtitle.config.motionThemeId
            : "apple-bento-glass";
        const mascot: MotionMascotId = isMotionMascotId(current.visual.motionMascot)
          ? current.visual.motionMascot
          : isMotionMascotId(current.subtitle.config?.motionMascot)
            ? current.subtitle.config.motionMascot
            : "stickman-scarf";
        nextSubConfig.motionThemeId = theme;
        nextSubConfig.motionMascot = mascot;
        return {
          ...current,
          visual: {
            ...current.visual,
            defaultBrollSource: "motion",
            motionThemeId: theme,
            motionMascot: mascot,
          },
          subtitle: { ...current.subtitle, config: nextSubConfig },
        };
      }
      delete nextSubConfig.motionThemeId;
      delete nextSubConfig.motionMascot;
      return {
        ...current,
        visual: {
          ...current.visual,
          defaultBrollSource: mode,
          motionThemeId: null,
          motionMascot: null,
        },
        subtitle: { ...current.subtitle, config: nextSubConfig },
      };
    });
  }

  function selectMotionTheme(themeId: MotionThemeId) {
    patchDraft((current) => ({
      ...current,
      visual: {
        ...current.visual,
        defaultBrollSource: "motion",
        motionThemeId: themeId,
        motionMascot: current.visual.motionMascot ?? activeMotionMascot,
      },
      subtitle: {
        ...current.subtitle,
        config: {
          ...current.subtitle.config,
          motionThemeId: themeId,
          motionMascot: current.visual.motionMascot ?? activeMotionMascot,
        },
      },
    }));
  }

  function selectMotionMascot(mascot: MotionMascotId) {
    patchDraft((current) => ({
      ...current,
      visual: {
        ...current.visual,
        defaultBrollSource: "motion",
        motionThemeId: current.visual.motionThemeId ?? activeMotionTheme,
        motionMascot: mascot,
      },
      subtitle: {
        ...current.subtitle,
        config: {
          ...current.subtitle.config,
          motionThemeId: current.visual.motionThemeId ?? activeMotionTheme,
          motionMascot: mascot,
        },
      },
    }));
  }

  function updateSubtitleConfig(patch: Record<string, string | number | boolean | null>) {
    patchDraft((current) => ({
      ...current,
      subtitle: {
        ...current.subtitle,
        presetId: null,
        config: {
          ...current.subtitle.config,
          ...patch,
        },
      },
    }));
  }

  function updateVideoDefaults(patch: Partial<NonNullable<BrandPayload["videoDefaults"]>>) {
    patchDraft((current) => ({
      ...current,
      videoDefaults: {
        ...current.videoDefaults,
        ...patch,
      },
    }));
  }

  async function runScriptAnalyze() {
    const trimmed = analyzeInput.trim();
    if (!trimmed || analyzing) return;
    setAnalyzing(true);
    setAnalyzeMessage(null);
    const isUrl = /^https?:\/\//i.test(trimmed);
    try {
      const response = await fetch("/api/brand-profiles/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isUrl ? { sampleUrl: trimmed } : { sampleText: trimmed }),
      });
      const data = await response.json().catch(() => null) as {
        niche?: string;
        audience?: string;
        tone?: string;
        analysisNotes?: string;
        error?: string;
      } | null;
      if (!response.ok || !data?.niche) {
        throw new Error(data?.error || "วิเคราะห์สไตล์ไม่สำเร็จ กรุณาลองอีกครั้ง");
      }
      patchDraft((current) => ({
        ...current,
        niche: data.niche ?? current.niche,
        audience: data.audience ?? current.audience,
        script: {
          ...current.script,
          tone: data.tone ?? current.script.tone,
          analysisNotes: data.analysisNotes ?? current.script.analysisNotes,
          sampleText: isUrl ? current.script.sampleText : trimmed.slice(0, BRAND_PROFILE_CAPS.longFieldChars),
        },
      }));
      setAnalyzeMessage({ tone: "ok", text: "วิเคราะห์และเติม นิช กลุ่มเป้าหมาย โทน และโน้ตสไตล์ให้แล้ว — ตรวจแก้ได้ทันที" });
    } catch (error) {
      setAnalyzeMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "วิเคราะห์สไตล์ไม่สำเร็จ",
      });
    } finally {
      setAnalyzing(false);
    }
  }

  async function runNicheDrilldown() {
    const seed = editable.niche.trim() || draft.niche.trim();
    if (!seed || drillingNiches) return;
    setDrillingNiches(true);
    setNicheError(null);
    try {
      const response = await fetch("/api/brand-profiles/niche-ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seed }),
      });
      const data = await response.json().catch(() => null) as { niches?: NicheIdea[]; error?: string } | null;
      if (!response.ok || !Array.isArray(data?.niches)) {
        throw new Error(data?.error || "ขุดนิชไม่สำเร็จ กรุณาลองอีกครั้ง");
      }
      setNicheIdeas(data.niches);
    } catch (error) {
      setNicheError(error instanceof Error ? error.message : "ขุดนิชไม่สำเร็จ");
    } finally {
      setDrillingNiches(false);
    }
  }

  function addBannedWord(raw: string) {
    const words = raw
      .split(/[,，\n]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (!words.length) return;
    patchDraft((current) => {
      const existing = new Set(current.script.bannedWords);
      for (const word of words) {
        if (existing.size >= BRAND_PROFILE_CAPS.bannedWords) break;
        existing.add(word.slice(0, 60));
      }
      return {
        ...current,
        script: { ...current.script, bannedWords: [...existing] },
      };
    });
    setBannedWordInput("");
  }

  function removeBannedWord(word: string) {
    patchDraft((current) => ({
      ...current,
      script: {
        ...current.script,
        bannedWords: current.script.bannedWords.filter((item) => item !== word),
      },
    }));
  }

  const highlightKeywords = draft.videoDefaults?.highlightKeywords ?? subtitleConfig.highlightKeywords === true;
  const statCards = draft.videoDefaults?.statCards ?? subtitleConfig.statCards === true;
  const punchZoom = draft.videoDefaults?.punchZoom ?? fullSelectedPack?.punchZoom ?? false;

  const patchBrand = (patch: Partial<Pick<BrandPayload, "name" | "niche" | "audience">>) =>
    patchDraft((current) => ({ ...current, ...patch }));
  const patchBrandMark = (patch: Partial<BrandPayload["brandMark"]>) =>
    patchDraft((current) => ({ ...current, brandMark: { ...current.brandMark, ...patch } }));
  const patchVoice = (patch: Partial<BrandPayload["voice"]>) =>
    patchDraft((current) => ({ ...current, voice: { ...current.voice, ...patch } }));
  const patchScript = (patch: Partial<BrandPayload["script"]>) =>
    patchDraft((current) => ({ ...current, script: { ...current.script, ...patch } }));

  const setName = (name: string) => patchBrand({ name });
  const setVoice = (voice: BrandPayload["voice"]) => patchDraft((current) => ({ ...current, voice }));
  const selectBrandMark = (assetId: string | null) => patchBrandMark({ assetId, enabled: assetId !== null });

  function selectTreatmentPolicy(value: string) {
    if (value === "adaptive") {
      updateVisual?.("treatmentPolicy", "adaptive");
      updateVisual?.("lockedTreatmentPresetId", null);
    } else {
      updateVisual?.("treatmentPolicy", "locked");
      if (!editable.visual.lockedTreatmentPresetId) {
        updateVisual?.("lockedTreatmentPresetId", library.treatmentPresets[0]?.id ?? null);
      }
    }
  }

  function setTransitionSound(on: boolean) {
    const sfxMode = on ? "subtle" : "none";
    updateVideoDefaults({ sfxMode });
    updateSubtitleConfig({ sfxMode });
  }

  function setHighlightKeywords(on: boolean) {
    updateVideoDefaults({ highlightKeywords: on });
    updateSubtitleConfig({ highlightKeywords: on });
  }

  function setStatCards(on: boolean) {
    updateVideoDefaults({ statCards: on });
    updateSubtitleConfig({ statCards: on });
  }

  function selectQuickStyle(style: (typeof BRAND_SUBTITLE_QUICK_STYLES)[number]) {
    updateSubtitleConfig({
      preset: style.preset,
      effect: style.effect,
      textColor: style.textColor,
      accentColor: style.accentColor,
      shadow: style.shadow,
      outline: style.outline,
      look: CURRENT_LOOK,
    });
  }

  /** A clip has one look, so a title style chosen now takes the brand's own captions along. */
  function selectTitleStyle(headlineHookPreset: HeadlineHookPreset) {
    patchDraft((current) => ({
      ...current,
      ...(typeof current.subtitle.config?.preset === "string"
        ? { subtitle: { ...current.subtitle, config: { ...current.subtitle.config, look: CURRENT_LOOK } } }
        : {}),
      videoDefaults: { ...current.videoDefaults, headlineHookEnabled: true, headlineHookPreset },
    }));
  }

  /** Any value that is not a saved preset goes back to the style above; the motion choice stays. */
  function selectSubtitlePreset(value: string) {
    const preset = library.subtitlePresets.find((item) => item.id === value);
    patchDraft((current) => {
      const preservedMotion: Record<string, string | number | boolean | null> = {};
      if (typeof current.subtitle.config?.motionThemeId === "string" && current.subtitle.config.motionThemeId) {
        preservedMotion.motionThemeId = current.subtitle.config.motionThemeId;
      }
      if (typeof current.subtitle.config?.motionMascot === "string" && current.subtitle.config.motionMascot) {
        preservedMotion.motionMascot = current.subtitle.config.motionMascot;
      }
      return {
        ...current,
        subtitle: preset
          ? { presetId: preset.id, config: { ...preset.config, ...preservedMotion } }
          : { presetId: null, config: preservedMotion },
      };
    });
  }

  const helperDisabled = disabled || busy !== null || !editable.niche.trim() || !editable.audience.trim();
  const proposedFormatLabel = proposal
    ? library.visualFormats.find((format) => format.id === proposal.primaryVisualFormatId)?.label
    : null;

  return {
    editable, showAllPacks, setShowAllPacks, analyzeInput, setAnalyzeInput, analyzing, analyzeMessage,
    nicheIdeas, drillingNiches, nicheError, bannedWordInput, setBannedWordInput, selectedPack, fullSelectedPack,
    basePack, effectiveSource, isMotionMode, activeMotionTheme, activeMotionMascot, visiblePacks,
    subtitleConfig, headlineEnabled, headlinePreset, activeMusicMood, activeTtsSpeed, activeSfxMode,
    activeBrollTransition, highlightKeywords, statCards, punchZoom, patchBrand, patchBrandMark, patchVoice,
    patchScript, setName, setVoice, selectBrandMark, selectTreatmentPolicy, setTransitionSound,
    setHighlightKeywords, setStatCards, selectQuickStyle, selectTitleStyle, selectSubtitlePreset, selectVisualMode,
    selectMotionTheme, selectMotionMascot, updateSubtitleConfig, updateVideoDefaults, runScriptAnalyze,
    runNicheDrilldown, addBannedWord, removeBannedWord, helperDisabled, proposedFormatLabel,
  };
}
