"use client";

import React, { memo } from "react";
import { firstLookMotionStyle } from "@/lib/subtitle-motion";
import { renderSubEl } from "./subtitle-renderer";
import type { Caption, SubPreset, SubTextEffect } from "./types";
import { usePlaybackMsDisplay } from "../_lib/playback-time";

export interface ActiveCaptionOverlayProps {
  cap: Caption | null;
  playing: boolean;
  subPosition: number;
  subDragRef: React.RefObject<{ startY: number; startPos: number } | null>;
  onSubPointerDown: (e: React.PointerEvent) => void;
  onSubPointerMove: (e: React.PointerEvent) => void;
  onSubPointerUp: () => void;
  onOpenStyleTab: () => void;
  onOpenFontTab: () => void;
  onResetPosition: () => void;
  // video-time → caption-time mapping (same formula as page.tsx videoMsToCaptionMs)
  durationMs: number;
  captionEndMs: number;
  subColor: string;
  subAccentColor: string;
  subPreset: SubPreset;
  subEffect: SubTextEffect;
  subFontFamily: string;
  subFontSize: number;
  subFontWeight: number;
  subShadow: boolean;
  subOutline: boolean;
  subOutlineSize: number;
  previewScale: number;
}

/**
 * Live subtitle overlay on the phone frame — the ONLY component that
 * re-renders 60×/sec during playback (usePlaybackMsDisplay). It is a leaf:
 * each commit is just this small subtree, not the 4,000-line page.
 *
 * This editor saves no look mark, so its captions move as in the first look.
 */
export const ActiveCaptionOverlay = memo(function ActiveCaptionOverlay({
  cap, playing, subPosition, subDragRef,
  onSubPointerDown, onSubPointerMove, onSubPointerUp,
  onOpenStyleTab, onOpenFontTab, onResetPosition,
  durationMs, captionEndMs,
  subColor, subAccentColor, subPreset, subEffect,
  subFontFamily, subFontSize, subFontWeight, subShadow, subOutline, subOutlineSize, previewScale,
}: ActiveCaptionOverlayProps) {
  const videoMs = usePlaybackMsDisplay();

  if (!cap) return null;
  const isDragging = !!subDragRef.current;

  const playheadMs = durationMs > 0 && captionEndMs > 0 ? videoMs * (captionEndMs / durationMs) : videoMs;

  const PREVIEW_FPS = 30;
  const capDurMs = Math.max(1, cap.endMs - cap.startMs);
  const capDurFrames = Math.max(1, Math.round((capDurMs / 1000) * PREVIEW_FPS));
  const elapsedMs = Math.max(0, Math.min(capDurMs, playheadMs - cap.startMs));
  // frame for the INNER text effects (glow-pulse/highlight/karaoke/
  // typewriter). -1 when paused = resting/fully-visible.
  const frame = playing ? Math.round((elapsedMs / 1000) * PREVIEW_FPS) : -1;

  const motion = firstLookMotionStyle({
    textEffect: subEffect,
    localFrame: frame,
    captionDurFrames: capDurFrames,
    fps: PREVIEW_FPS,
  }, previewScale);

  return (
    <div
      className="absolute z-20 group"
      style={{
        top: `${subPosition}%`,
        left: "4%",
        right: "4%",
        transform: "translateY(-50%)",
        cursor: isDragging ? "grabbing" : "grab",
      }}
      onPointerDown={onSubPointerDown}
      onPointerMove={onSubPointerMove}
      onPointerUp={onSubPointerUp}
      onPointerCancel={onSubPointerUp}
    >
      {/* Hover border */}
      <div className="absolute -inset-x-2 -inset-y-1 rounded pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity"
        style={{ border: "1px dashed rgba(124,58,237,0.55)" }} />

      {/* Quick actions — float ABOVE the subtitle text */}
      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 opacity-0 group-hover:opacity-100 transition-opacity flex gap-1 pointer-events-auto whitespace-nowrap">
        <span className="text-[9px] text-violet-400 bg-black/70 rounded px-1.5 py-0.5">↕{subPosition}%</span>
        <button onClick={e => { e.stopPropagation(); onOpenStyleTab(); }}
          className="px-1.5 py-0.5 bg-violet-600 rounded text-[9px] text-white font-bold hover:bg-violet-500">Style</button>
        <button onClick={e => { e.stopPropagation(); onOpenFontTab(); }}
          className="px-1.5 py-0.5 bg-[#1e1e28] border border-[#3a3a4a] rounded text-[9px] text-slate-300 hover:bg-[#2a2a36]">Font</button>
        <button onClick={e => { e.stopPropagation(); onResetPosition(); }}
          className="px-1.5 py-0.5 bg-[#1e1e28] border border-[#3a3a4a] rounded text-[9px] text-slate-400 hover:bg-[#2a2a36]">↺</button>
      </div>

      {/* Subtitle text — matches Remotion render exactly.
          data-subtitle-text lets the :fullscreen CSS upscale the font
          when the phone-frame is fullscreened, so the subtitle stays
          legible at viewport-width sizes. */}
      <div data-subtitle-text style={{ width: "100%", textAlign: "center" }} onClick={e => { e.stopPropagation(); onOpenFontTab(); }}>
        <div style={{ ...motion, display: "flex", justifyContent: "center", alignItems: "center" }}>
          {renderSubEl(cap.text, subColor, subAccentColor, cap.tag === "hook", subPreset, subFontFamily, subFontSize, subFontWeight, previewScale, subEffect, frame, capDurFrames, subShadow, subOutline, subOutlineSize)}
        </div>
      </div>
    </div>
  );
});
