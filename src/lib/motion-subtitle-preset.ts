import type { SubtitleStylePresetConfig } from "@/lib/editor-style-preset-contract";
import type { MotionThemeId } from "@/lib/motion-broll-catalog";

/** Shared starting look for a motion clip. A window edit never resets the clip's subtitles. */
export function motionThemeDefaultSubtitlePreset(
  motionThemeId: MotionThemeId,
  brandStyle?: SubtitleStylePresetConfig | null,
): SubtitleStylePresetConfig {
  const illustrated = motionThemeId === "doodle-explainer" || motionThemeId === "paper-cutout-doc";
  const chatOrBento = motionThemeId === "social-chat-sim" || motionThemeId === "apple-bento-glass";
  const accent = motionThemeId === "paper-cutout-doc" ? "#FACC15"
    : illustrated || chatOrBento ? "#38BDF8" : "#2563EB";
  return {
    preset: "box-white",
    effect: illustrated ? "highlight" : "pop",
    fontFamily: brandStyle?.fontFamily || "Kanit",
    fontSize: illustrated ? 64 : chatOrBento ? 56 : 54,
    fontWeight: 600,
    bold: true,
    textColor: "#111827",
    accentColor: brandStyle?.accentColor || accent,
    outline: false,
    outlineSize: 4,
    shadow: true,
    verticalPos: illustrated || chatOrBento || motionThemeId === "cue-step-board" ? 82 : 55,
    highlightKeywords: !illustrated,
    statCards: false,
    cardLen: illustrated ? "sentence" : "3",
  };
}
