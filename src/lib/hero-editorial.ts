import { matchCaptionTimedWords } from "@/lib/caption-timed-words";
import type { HeadlineHookConfig } from "@/lib/headline-hook";
import { lookField, withLookText, type Look } from "@/lib/look";
import { captionPointNumbers } from "@/lib/numbered-points";
import {
  formatSubtitleCardDisplayText,
  sanitizeSubtitleDisplayText,
  smoothFlashPopupTimings,
} from "@/lib/subtitle-text-sanitization";
import { effectiveSfxMode, type SfxMode, type TransitionSfxCue } from "@/lib/transition-sfx";
import type {
  SubtitleOverlayConfig,
  SubtitleStylePreset,
  SubtitleTextEffect,
} from "@/remotion/types";

export type HeroEditorialCaption = {
  text: string;
  startMs: number;
  endMs: number;
  tag: "hook" | "body" | "cta";
};

export type HeroSubtitleDesign = {
  fontFamily: string;
  positionTopPercent: number;
  fontSize: number;
  fontWeight: number;
  color: string;
  accentColor: string;
  stylePreset: SubtitleStylePreset;
  textEffect: SubtitleTextEffect;
  shadow?: boolean;
  outline?: boolean;
  outlineSize?: number;
  highlightKeywords?: boolean;
  numberPoints?: boolean;
  statCards?: boolean;
  look?: Look;
};

export type HeroTimedWord = {
  word: string;
  startMs: number;
  endMs: number;
};

/**
 * Shared editorial seam used by Hero Studio and internal Story Film renders.
 * Callers own caption/alignment policy; this module owns the exact Remotion
 * SubtitleOverlayComposition contract so preview and final burn cannot drift.
 */
export function buildHeroSubtitleOverlayConfig(input: {
  baseVideoUrl: string;
  captions: HeroEditorialCaption[];
  durationMs: number;
  fps?: number;
  design: HeroSubtitleDesign;
  headlineHook?: HeadlineHookConfig | null;
  sfxMode?: SfxMode;
  sfxCues?: TransitionSfxCue[];
  words?: readonly HeroTimedWord[] | null;
}): SubtitleOverlayConfig {
  const fps = input.fps ?? 30;
  const lastEndMs = input.captions.at(-1)?.endMs ?? 0;
  const durationMs = Math.max(input.durationMs, lastEndMs);
  const design = input.design;
  const resolvedSfxMode = effectiveSfxMode(input.sfxMode);
  const timedWords = Array.isArray(input.words) ? input.words : [];
  const durationInFrames = Math.max(1, Math.round((durationMs / 1_000) * fps));
  const pointNumbers = captionPointNumbers(input.captions, {
    numberPoints: design.numberPoints, preset: design.stylePreset, effect: design.textEffect, fontSize: design.fontSize,
  });
  const visibleCaptions = input.captions
    .map((caption, index) => ({
      caption,
      pointNumber: pointNumbers.get(index),
      displayText: withLookText(design.look, () => formatSubtitleCardDisplayText(caption.text.trim(), design.fontSize)),
    }))
    .filter(({ displayText }) => displayText.length > 0);
  const canReserveTailFrames = durationInFrames >= visibleCaptions.length;
  let frameCursor = 0;
  const rawPopups = visibleCaptions.flatMap(({ caption, displayText, pointNumber }, visibleIdx) => {
    if (frameCursor >= durationInFrames) return [];
    const remainingAfter = visibleCaptions.length - 1 - visibleIdx;
    const maxEnd = canReserveTailFrames ? durationInFrames - remainingAfter : durationInFrames;
    const maxStart = Math.max(frameCursor, maxEnd - 1);
    const rawStart = Math.max(0, Math.round((caption.startMs / 1_000) * fps));
    const rawEnd = Math.round((caption.endMs / 1_000) * fps);
    const start = Math.min(Math.max(frameCursor, rawStart), maxStart);
    const end = Math.min(maxEnd, Math.max(start + 1, rawEnd));
    if (end <= start) return [];
    frameCursor = end;
    const matchedWords = matchCaptionTimedWords({
      captionText: displayText,
      startMs: caption.startMs,
      endMs: caption.endMs,
      startFrame: start,
      endFrame: end,
      fps,
      timedWords,
    }).map((w) => ({
      ...w,
      word: sanitizeSubtitleDisplayText(w.word) || w.word,
    }));
    return [{
      text: displayText,
      start,
      end,
      tag: caption.tag,
      isHighlight: caption.tag === "hook",
      color: design.stylePreset === "karaoke-box" || design.highlightKeywords
        ? design.color
        : caption.tag === "hook"
          ? design.accentColor
          : design.color,
      accentColor: design.accentColor,
      fontWeight: design.fontWeight,
      topPercent: design.positionTopPercent,
      size: design.fontSize,
      stylePreset: design.stylePreset,
      ...(matchedWords.length > 0 ? { words: matchedWords } : {}),
      ...(pointNumber ? { pointNumber } : {}),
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
  return {
    videoUrl: input.baseVideoUrl,
    keywordPopups,
    durationInFrames,
    ...(input.headlineHook?.enabled ? { headlineHook: input.headlineHook } : {}),
    fontFamily: design.fontFamily,
    subtitleStylePreset: design.stylePreset,
    subtitleTextEffect: design.textEffect,
    subtitleAccentColor: design.accentColor,
    ...(design.shadow !== undefined ? { subtitleShadow: design.shadow } : {}),
    ...(design.outline !== undefined ? { subtitleOutline: design.outline } : {}),
    ...(design.outlineSize !== undefined ? { subtitleOutlineSize: design.outlineSize } : {}),
    ...(design.highlightKeywords ? { subtitleHighlightKeywords: true } : {}),
    ...(design.statCards ? { subtitleStatCards: true } : {}),
    ...lookField(design.look),
    ...(resolvedSfxMode === "subtle" ? { sfxMode: "subtle" } : {}),
    ...(resolvedSfxMode === "subtle" && input.sfxCues?.length ? { sfxCues: input.sfxCues } : {}),
  };
}

export const buildEditorialSubtitleOverlay = buildHeroSubtitleOverlayConfig;
