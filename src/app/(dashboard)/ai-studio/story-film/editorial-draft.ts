import type { Look } from "@/lib/look";

export type EditorialDraft = {
  subtitlesEnabled: boolean;
  subtitleMode: "sentence" | "1" | "2" | "3" | "4";
  subtitleStylePreset: "stroke" | "classic-yellow" | "bold-shadow" | "box-rounded" | "news";
  subtitleTextEffect: "pop" | "fade" | "quick" | "highlight" | "karaoke" | "typewriter";
  subtitlePosition: "top" | "middle" | "bottom";
  subtitleFontFamily: "Kanit" | "Prompt" | "Sarabun" | "Mitr" | "Noto Sans Thai";
  subtitleFontSize: number;
  subtitleFontWeight: 400 | 500 | 600 | 700 | 800 | 900;
  headlineHook: {
    enabled: boolean;
    headline: string;
    subheadline?: string;
    durationMs: number;
    preset: "viral" | "news" | "clean";
    topPercent: number;
    fontFamily?: "Kanit" | "Prompt" | "Sarabun" | "Mitr" | "Noto Sans Thai";
    fontSize?: number;
    fontWeight?: 400 | 600 | 900;
    subheadlineFontSize?: number;
    look?: Look;
  };
};

export const DEFAULT_EDITORIAL_DRAFT: EditorialDraft = {
  subtitlesEnabled: true,
  subtitleMode: "sentence",
  subtitleStylePreset: "stroke",
  subtitleTextEffect: "pop",
  subtitlePosition: "bottom",
  subtitleFontFamily: "Kanit",
  subtitleFontSize: 60,
  subtitleFontWeight: 600,
  headlineHook: {
    enabled: false,
    headline: "",
    durationMs: 8_000,
    preset: "viral",
    topPercent: 20,
    fontFamily: "Kanit",
    fontWeight: 600,
  },
};

/**
 * The form of a saved film. The saved title goes in first: a field this form does not show stays, and an untouched
 * form reads exactly like the saved one, which is what lets the film be approved.
 */
export function editorialDraftOf(saved: unknown): EditorialDraft {
  const value = saved && typeof saved === "object" ? saved as Record<string, unknown> : {};
  const headline = value.headlineHook && typeof value.headlineHook === "object"
    ? value.headlineHook as Record<string, unknown>
    : {};
  return {
    subtitlesEnabled: value.subtitlesEnabled !== false,
    subtitleMode: ["sentence", "1", "2", "3", "4"].includes(String(value.subtitleMode))
      ? value.subtitleMode as EditorialDraft["subtitleMode"] : "sentence",
    subtitleStylePreset: ["stroke", "classic-yellow", "bold-shadow", "box-rounded", "news"].includes(String(value.subtitleStylePreset))
      ? value.subtitleStylePreset as EditorialDraft["subtitleStylePreset"] : "stroke",
    subtitleTextEffect: ["pop", "fade", "quick", "highlight", "karaoke", "typewriter"].includes(String(value.subtitleTextEffect))
      ? value.subtitleTextEffect as EditorialDraft["subtitleTextEffect"] : "pop",
    subtitlePosition: ["top", "middle", "bottom"].includes(String(value.subtitlePosition))
      ? value.subtitlePosition as EditorialDraft["subtitlePosition"] : "bottom",
    subtitleFontFamily: ["Kanit", "Prompt", "Sarabun", "Mitr", "Noto Sans Thai"].includes(String(value.subtitleFontFamily))
      ? value.subtitleFontFamily as EditorialDraft["subtitleFontFamily"] : "Kanit",
    subtitleFontSize: typeof value.subtitleFontSize === "number"
      ? Math.min(96, Math.max(44, Math.round(value.subtitleFontSize))) : 60,
    subtitleFontWeight: [400, 500, 600, 700, 800, 900].includes(Number(value.subtitleFontWeight))
      ? Number(value.subtitleFontWeight) as EditorialDraft["subtitleFontWeight"] : 600,
    headlineHook: {
      ...(headline as Partial<EditorialDraft["headlineHook"]>),
      enabled: headline.enabled === true,
      headline: typeof headline.headline === "string" ? headline.headline : "",
      ...(typeof headline.subheadline === "string" ? { subheadline: headline.subheadline } : {}),
      durationMs: typeof headline.durationMs === "number" ? headline.durationMs : 8_000,
      preset: headline.preset === "news" || headline.preset === "clean" ? headline.preset : "viral",
      topPercent: typeof headline.topPercent === "number" ? headline.topPercent : 20,
      fontFamily: ["Kanit", "Prompt", "Sarabun", "Mitr", "Noto Sans Thai"].includes(String(headline.fontFamily))
        ? headline.fontFamily as EditorialDraft["subtitleFontFamily"] : "Kanit",
      ...(typeof headline.fontSize === "number" ? { fontSize: headline.fontSize } : {}),
      fontWeight: headline.fontWeight === 400 || headline.fontWeight === 900 ? headline.fontWeight : 600,
      ...(typeof headline.subheadlineFontSize === "number" ? { subheadlineFontSize: headline.subheadlineFontSize } : {}),
    },
  };
}
