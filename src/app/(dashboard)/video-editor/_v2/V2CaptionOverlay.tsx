"use client";

import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import type { CaptionTimedWordInput } from "@/lib/caption-timed-words";
import { firstLookMotionStyle, subtitleMotionStyle } from "@/lib/subtitle-motion";
import { isCurrentLook } from "@/lib/look";
import { captionPointNumbers } from "@/lib/numbered-points";
import { overlayCaptionTop, previewCaptions } from "@/lib/overlay-caption-placement";
import type { OverlayMotionCard } from "@/lib/motion-visible-copy";
import type { StatCardItem } from "@/lib/stat-cards";
import type { HeadlineHookConfig } from "@/lib/headline-hook";
import { renderSubEl } from "../_components/subtitle-renderer";
import type { SubPreset } from "../_components/types";
import { resolveV2FontWeight, type V2Caption, type V2CardOverrides, type V2SubConfig } from "./subtitle-style";
import { subtitlePreviewEffectFrame } from "./subtitle-preview-frame";

const PREVIEW_FPS = 30;
const toPreviewFrame = (ms: number) => Math.round((ms / 1000) * PREVIEW_FPS);

/**
 * ซับสดบน preview ของ v2 — ใช้ `renderSubEl` ตัวเดียวกับ Remotion render
 * (สี preset/นีออน/กล่อง + เอฟเฟกต์ per-word ตรงกับไฟล์ที่ burn 100%) แทน
 * approximation เดิมที่ทำให้ "นีออนไม่เขียว/เอฟเฟกต์ไม่ขยับ" (QA 07-03).
 *
 * ใช้จังหวะเดียวกับ AnimatedSubtitle และตัวประกอบภาพตอนส่งออก
 *
 * ลากซับขึ้น/ลงบนจอได้เหมือน v1 (pointer drag → verticalPos %)
 */
export const V2CaptionOverlay = memo(function V2CaptionOverlay({
  captions, overrides, cfg, videoRef, playing, onVerticalPos, suppressUntilMs = 0, statCards, headlineHook, motionCards, words, clipMs, dragScale,
}: {
  captions: V2Caption[];
  overrides: V2CardOverrides;
  cfg: V2SubConfig;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  playing: boolean;
  onVerticalPos: (pos: number) => void;
  /** Hide the visual overlay until this point without changing source caption timing. */
  suppressUntilMs?: number;
  statCards?: readonly StatCardItem[];
  headlineHook?: HeadlineHookConfig | null;
  /** What the motion cards of the base video say. */
  motionCards?: readonly OverlayMotionCard[];
  /** When each word is said. Karaoke and highlight follow it here as they do in the file. */
  words?: readonly CaptionTimedWordInput[] | null;
  /** How long the clip is, as the file gets it. */
  clipMs?: number;
  /** Optional CSS transform scale of the parent container so vertical drag tracks pointer pixels 1:1. */
  dragScale?: number;
}) {
  const pointNumbers = useMemo(() => captionPointNumbers(captions, cfg), [captions, cfg]);
  const shown = useMemo(
    () => previewCaptions(captions, { fps: PREVIEW_FPS, suppressUntilMs, headlineHook, motionCards, topPercent: cfg.verticalPos, look: cfg.look, words, pointNumbers, clipMs }),
    [captions, suppressUntilMs, headlineHook, motionCards, cfg.verticalPos, cfg.look, words, pointNumbers, clipMs],
  );
  // 60fps playback clock — leaf re-render เฉพาะคอมโพเนนต์นี้ (แบบเดียวกับ
  // usePlaybackMsDisplay ของ v1 แต่ผูกกับ videoRef ตรง ๆ ไม่ใช้ singleton ร่วม)
  const [videoMs, setVideoMs] = useState(0);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v) setVideoMs(v.currentTime * 1000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [videoRef]);

  // scale ตามความกว้างจริงของกรอบ 9/16 (เฟรม render = 1080px)
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.3);
  useEffect(() => {
    const el = rootRef.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / 1080 || 0.3));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ลากเลื่อนตำแหน่ง (พอร์ตจาก v1 page.tsx onSubPointerDown/Move/Up)
  const dragRef = useRef<{ startY: number; startPos: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  function onPointerDown(e: React.PointerEvent) {
    e.preventDefault();
    dragRef.current = { startY: e.clientY, startPos: shown[activeIdx]?.topPercent ?? cfg.verticalPos };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    const frame = rootRef.current?.parentElement;
    if (!d || !frame) return;
    setDragging(true);
    const height = dragScale && dragScale !== 1 ? frame.clientHeight * dragScale : frame.clientHeight;
    const dpct = ((e.clientY - d.startY) / height) * 100;
    onVerticalPos(Math.min(95, Math.max(10, Math.round(d.startPos + dpct))));
  }
  function onPointerUp() { dragRef.current = null; setDragging(false); }

  const activeIdx = shown.findIndex((c) => c.dur > 0 && videoMs >= c.startMs && videoMs < c.endMs);
  const popup = shown[activeIdx]?.popup;
  const cap = popup ? captions[popup.index] : null;
  const visibleFromMs = shown[activeIdx]?.startMs ?? 0;
  const followsWords = cfg.effect === "karaoke" || cfg.effect === "highlight";
  const wordTimings = useMemo(() => {
    if (!followsWords || !popup?.words?.length) return undefined;
    const origin = toPreviewFrame(visibleFromMs);
    return popup.words.map((word) => ({
      word: word.word,
      startFrame: Math.max(0, word.startFrame - origin),
      endFrame: Math.max(1, word.endFrame - origin),
    }));
  }, [popup, followsWords, visibleFromMs]);
  if (!cap || !popup) return <div ref={rootRef} className="hidden" />;
  const topPercent = overlayCaptionTop(popup.text, dragging ? cfg.verticalPos : shown[activeIdx].topPercent, videoMs, statCards);
  if (topPercent === null) return <div ref={rootRef} className="hidden" />;

  const { startMs: visibleStartMs, endMs: visibleEndMs } = shown[activeIdx];
  const capDurMs = Math.max(1, visibleEndMs - visibleStartMs);
  const capDurFrames = Math.max(1, Math.round((capDurMs / 1000) * PREVIEW_FPS));
  const elapsedMs = Math.max(0, Math.min(capDurMs, videoMs - visibleStartMs));
  // Keep frame-based text effects frozen at the playhead while paused so the
  // preview stays pixel-consistent with the frame that will be burned.
  const frame = subtitlePreviewEffectFrame({ elapsedMs, fps: PREVIEW_FPS });

  const currentLook = isCurrentLook(cfg.look);
  const motion = (currentLook ? subtitleMotionStyle : firstLookMotionStyle)({
    textEffect: cfg.effect,
    // The first look shows a paused caption at rest.
    localFrame: currentLook || playing ? frame : -1,
    captionDurFrames: capDurFrames,
    fps: PREVIEW_FPS,
    contiguousPrev: popup.contiguousPrev,
    contiguousNext: popup.contiguousNext,
  }, scale);

  const ov = overrides[popup.index] ?? {};
  const textColor = ov.textColor ?? cfg.textColor;
  const accentColor = ov.accentColor ?? cfg.accentColor;
  const isHook = cap.tag === "hook" && cfg.preset !== "karaoke-box";

  return (
    <div
      ref={rootRef}
      className="absolute z-20 group"
      style={{
        top: `${topPercent}%`, left: "4%", right: "4%",
        transform: "translateY(-50%)",
        cursor: dragging ? "grabbing" : "grab",
        touchAction: "none",
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div className="absolute -inset-x-2 -inset-y-1 rounded pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity"
        style={{ border: "1px dashed rgba(139,92,246,.55)" }} />
      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 pointer-events-none whitespace-nowrap rounded bg-black/70 px-1.5 py-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
        style={{ fontSize: 9, color: "#a78bfa" }}>
        ↕ ลากปรับตำแหน่ง · {topPercent}%
      </div>
      <div style={{ width: "100%", textAlign: "center" }}>
        <div style={{ ...motion, display: "flex", justifyContent: "center", alignItems: "center" }}>
          {renderSubEl(
            popup.text, textColor, accentColor, isHook,
            cfg.preset as SubPreset, cfg.fontFamily, cfg.fontSize, resolveV2FontWeight(cfg),
            scale, cfg.effect, frame, capDurFrames,
            cfg.shadow, cfg.outline, cfg.outlineSize,
            Boolean(cfg.highlightKeywords), wordTimings, popup.pointNumber, cfg.look,
          )}
        </div>
      </div>
    </div>
  );
});
