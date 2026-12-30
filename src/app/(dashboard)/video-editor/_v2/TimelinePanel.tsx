"use client";

/**
 * Timeline หลายแทร็ก + waveform เสียงพูดสำหรับอ้างอิง (จอ 4b ล่าง, P6b) — decision #5:
 *   พาดหัว/ซับ = ลากขอบเวลาได้ · บีโรล = ลากเส้นแบ่งร่วม + คลิก jump ·
 *   อวตาร/ซับ = เปิด–ปิดโดยไม่ลบการตั้งค่า · โลโก้ควบคุมจากพาเนลโลโก้ · เพลง = คลิก jump
 * สีแทร็กคงที่ตาม Design System: อวตารม่วง · บีโรลฟ้า · พาดหัวส้ม · ซับเหลือง · เพลงชมพู
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { brollTimelineLabel } from "@/lib/broll-window-ux";
import { Eye, EyeOff, Play, Pause, Magnet, Redo2, ZoomIn, ZoomOut, Undo2 } from "lucide-react";
import { color, font, themed, withAlpha } from "./tokens";
import type { V2Caption } from "./subtitle-style";
import { useAudioPeaks } from "../_components/useAudioPeaks";
import { WaveformCanvas } from "../_components/WaveformCanvas";
import { snapPointsFromPeaks, snapToNearest } from "../_components/waveform-snap";
import { brollWindowSpans, type BrollWindowSpan } from "@/lib/broll-spans";
import { startPlayback } from "@/lib/media-playback";
import {
  BROLL_TIMELINE_TOLERANCE_MS,
  moveBrollBoundary,
  type BrollBoundaryMove,
} from "@/lib/broll-timeline-boundary";
import { AVATAR_FADE_DURATION_SEC } from "@/lib/avatar-fade";
import { nextTimelineScrollLeft } from "./timeline-wheel-scroll";
import {
  avatarLayerUnavailableReason,
  type EditableEditorLayer,
} from "@/lib/editor-layer-visibility";
import {
  MAX_HEADLINE_HOOK_DURATION_MS,
  MIN_HEADLINE_HOOK_DURATION_MS,
  type HeadlineHookConfig,
} from "@/lib/headline-hook";

const TRACK_H = 26;
const LABEL_W = 112;
const MIN_CARD_MS = 300;
const SNAP_MS = 120;

function fmt(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** ดึงช่วงบีโรลจาก render config: ลอง bgVideos จริงก่อน (brollWindowSpans) —
 * ว่าง (งานเก่า/ไม่มี field) ถึง fail-open กลับไปบล็อกเดียวเต็มคลิปแบบเดิม */
function brollSpansFromConfig(config: Record<string, unknown> | null | undefined, durMs: number): BrollWindowSpan[] {
  const real = brollWindowSpans(config, durMs);
  if (real.length > 0) return real;
  return [{ index: 0, startMs: 0, endMs: durMs, label: "บีโรลอัตโนมัติ", src: "" }];
}

/** Give short captions room for Thai words, keeping long clips at the usual 24 px/s. */
const openingZoom = (durationMs: number) => Math.round(Math.max(24, Math.min(58, 1_044_000 / durationMs)));

export function TimelinePanel({
  captions, onCaptionsChange, onUndo, onRedo, canUndo, canRedo,
  selected, onSelect, onEditCaption,
  videoRef, timeMs, durationMs, onScrub, newLook,
  config, hasAvatar, isUploadedPresenter = false, avatarMode, avatarIntroMs, avatarTailMs, avatarFadeApplies,
  voiceUrl, brollTimelineSpans, onSelectBrollWindow, onBrollBoundaryChange,
  editedWindowIndices, disabledWindowIndices, selectedWindowIndex,
  layerVisibility, layerAvailability, onLayerVisibilityChange,
  layerControlsDisabled = false,
  headlineHook, onHeadlineHookDurationChange,
  musicChange,
}: {
  captions: V2Caption[];
  onCaptionsChange: (next: V2Caption[], commit: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  selected: number;
  onSelect: (i: number) => void;
  /** Clicking a caption body opens its text editor; timing handles only select. */
  onEditCaption: (i: number) => void;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  timeMs: number;
  durationMs: number;
  /** optimistic seek: playhead/ซับตาม pointer ทันที ไม่รอ timeupdate (~4Hz) ของ <video> */
  onScrub?: (ms: number) => void;
  config: Record<string, unknown> | null;
  hasAvatar: boolean;
  isUploadedPresenter?: boolean;
  avatarMode: string | null;
  avatarIntroMs: number;
  avatarTailMs: number;
  /** Fade indicator follows the shared render truth. Upload-cutaway uses hard,
   *  time-gated presenter ranges and therefore does not advertise a dissolve. */
  avatarFadeApplies: boolean;
  voiceUrl: string | null;
  /** Effective spans including browser-staged timing edits. */
  brollTimelineSpans?: readonly BrollWindowSpan[];
  /** เลือกหน้าต่างบีโรล (index ใน config.bgVideos[]) — parent เป็นผู้ตัดสิน feature access. */
  onSelectBrollWindow?: (index: number) => void;
  /** Stage one shared boundary; the free B-roll re-render persists it after Apply. */
  onBrollBoundaryChange?: (leftIndex: number, targetMs: number) => void;
  /** index (ใน config.bgVideos[]) ของหน้าต่างที่แก้ไว้ในเซสชันนี้แต่ยังไม่ apply — จุดม่วงบนคลิป (Task 11) */
  editedWindowIndices?: ReadonlySet<number>;
  /** B-roll windows that are currently disabled (includes optimistic staged visibility). */
  disabledWindowIndices?: ReadonlySet<number>;
  /** index (ใน config.bgVideos[]) ของหน้าต่างที่เลือกอยู่ตอนนี้ (inspector เปิดอยู่) — วาด
   *  เป็น outline ม่วง 2px รอบคลิป, แยกจากจุดม่วง (editedWindowIndices) และเส้นประ
   *  (disabledWindowIndices); หายไปเมื่อ inspector ปิด (HERO-63). */
  selectedWindowIndex?: number | null;
  layerVisibility: Record<EditableEditorLayer, boolean>;
  layerAvailability: Record<EditableEditorLayer, boolean>;
  onLayerVisibilityChange: (layer: EditableEditorLayer, enabled: boolean) => void;
  layerControlsDisabled?: boolean;
  headlineHook?: HeadlineHookConfig;
  /** EP5 U7: the music changed in the Post phase (null = the video's own music, as before). */
  musicChange?: { present: boolean; label: string } | null;
  onHeadlineHookDurationChange?: (durationMs: number) => void;
  /** Use the Studio labels and open short clips wide enough to read the captions. */
  newLook?: boolean;
}) {
  const [pxPerSec, setPxPerSec] = useState(24);
  const [zoomChosen, setZoomChosen] = useState(!newLook);
  const [snap, setSnap] = useState(true);
  const [playing, setPlaying] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ idx: number; edge: "l" | "r"; startX: number; origStart: number; origEnd: number } | null>(null);
  const brollBoundaryDragRef = useRef<{
    leftIndex: number;
    startX: number;
    originalBoundaryMs: number;
    windows: BrollWindowSpan[];
  } | null>(null);
  const brollBoundaryDraftRef = useRef<BrollBoundaryMove | null>(null);
  const [brollBoundaryDraft, setBrollBoundaryDraftState] = useState<BrollBoundaryMove | null>(null);
  const headlineDragRef = useRef<{ startX: number; originalDurationMs: number } | null>(null);
  const scrubbingRef = useRef(false);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const onTimelineWheel = (event: WheelEvent) => {
      // ระหว่างลากขอบการ์ด/scrub playhead ห้าม scroll — onEdgeMove/scrub คำนวณจาก
      // clientX viewport-space, scroll เปลี่ยนตำแหน่งใต้เมาส์ระหว่างลากทำขอบซับเพี้ยน
      if (dragRef.current || brollBoundaryDragRef.current || scrubbingRef.current) return;
      const nextScrollLeft = nextTimelineScrollLeft({
        scrollLeft: scroller.scrollLeft,
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        ctrlKey: event.ctrlKey,
      });
      if (nextScrollLeft == null) return;
      event.preventDefault();
      scroller.scrollLeft = nextScrollLeft;
    };
    // React 19 delegates wheel as passive; use a native non-passive listener so consuming
    // a Timeline gesture can stop the page from scrolling at the same time.
    scroller.addEventListener("wheel", onTimelineWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onTimelineWheel);
  }, []);

  const durMs = Math.max(durationMs, 1000);
  const headlineStart = headlineHook?.startMs ?? 0;
  // Once, when the length is known: a later change of it, as in a drag, never moves the scale under the hand.
  if (!zoomChosen && durationMs > 0) {
    setZoomChosen(true);
    setPxPerSec(openingZoom(durationMs));
  }
  const widthPx = (durMs / 1000) * pxPerSec;
  const toPx = (ms: number) => (ms / 1000) * pxPerSec;
  const bgmFile = (config as { bgmFile?: string } | null)?.bgmFile;
  const configuredBrollSpans = useMemo(() => brollSpansFromConfig(config, durMs), [config, durMs]);
  const baseBrollSpans = useMemo(
    () => brollTimelineSpans?.length ? [...brollTimelineSpans] : configuredBrollSpans,
    [brollTimelineSpans, configuredBrollSpans],
  );
  const brollSpans = useMemo(() => {
    if (!brollBoundaryDraft) return baseBrollSpans;
    return baseBrollSpans.map((span) => {
      const change = brollBoundaryDraft.changes.find((item) => item.index === span.index);
      if (!change) return span;
      return {
        ...span,
        ...(change && "startMs" in change ? { startMs: change.startMs } : {}),
        ...(change && "endMs" in change ? { endMs: change.endMs } : {}),
      };
    });
  }, [baseBrollSpans, brollBoundaryDraft]);

  // Waveform เสียงพากย์ (fail-open: โหลด/decode ไม่ได้ = ไม่มีเลน, snap ตกกลับแบบเดิม)
  const { peaks, durationMs: waveDurMs } = useAudioPeaks(voiceUrl);
  const waveMs = waveDurMs || durMs;
  const audioSnapPoints = useMemo(
    () => (peaks?.length ? snapPointsFromPeaks(peaks, waveMs / peaks.length) : []),
    [peaks, waveMs],
  );

  const pendingSeekRef = useRef<number | null>(null);

  function seekTo(ms: number) {
    const clamped = Math.max(0, Math.min(durMs, ms));
    onScrub?.(clamped); // playhead ตามทันที — <video> ค่อย seek ตาม
    const v = videoRef.current;
    if (!v) return;
    // ระหว่าง seek เดิมยังไม่จบ อย่ายิงซ้ำรัว ๆ (แต่ละ seek ของ H.264 กินเวลาได้เป็น
    // ร้อย ms) — เก็บเป้าไว้แล้วค่อย flush ตอน move ถัดไป/ปล่อยนิ้ว
    if (v.seeking) { pendingSeekRef.current = clamped; return; }
    pendingSeekRef.current = null;
    v.currentTime = clamped / 1000;
  }

  function flushPendingSeek() {
    const p = pendingSeekRef.current;
    const v = videoRef.current;
    if (p != null && v) { pendingSeekRef.current = null; v.currentTime = p / 1000; }
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) { void startPlayback(v).then(setPlaying); } else { v.pause(); setPlaying(false); }
  }

  /** จุด snap: จุดเปลี่ยนเสียงพูด (ก่อน) > ขอบการ์ดข้างเคียง > วินาทีเต็ม */
  function snapMs(raw: number, idx: number): number {
    if (!snap) return raw;
    if (audioSnapPoints.length && audioSnapPoints.some((p) => Math.abs(p - raw) <= SNAP_MS)) {
      return snapToNearest(raw, audioSnapPoints, SNAP_MS);
    }
    const points: number[] = [0, durMs];
    captions.forEach((c, i) => { if (i !== idx) { points.push(c.startMs, c.endMs); } });
    for (let s = 0; s <= durMs; s += 1000) points.push(s);
    let best = raw;
    let bestDist = SNAP_MS + 1;
    for (const p of points) {
      const d = Math.abs(p - raw);
      if (d < bestDist) { best = p; bestDist = d; }
    }
    return bestDist <= SNAP_MS ? best : raw;
  }

  function onEdgeDown(e: React.PointerEvent, idx: number, edge: "l" | "r") {
    e.preventDefault();
    e.stopPropagation();
    const c = captions[idx];
    dragRef.current = { idx, edge, startX: e.clientX, origStart: c.startMs, origEnd: c.endMs };
    onSelect(idx);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onEdgeMove(e: React.PointerEvent) {
    const d = dragRef.current;
    if (!d) return;
    const deltaMs = ((e.clientX - d.startX) / pxPerSec) * 1000;
    const next = captions.map((c) => ({ ...c }));
    const cap = next[d.idx];
    const prevEnd = d.idx > 0 ? next[d.idx - 1].endMs : 0;
    const nextStart = d.idx < next.length - 1 ? next[d.idx + 1].startMs : durMs;
    if (d.edge === "l") {
      cap.startMs = Math.round(Math.min(cap.endMs - MIN_CARD_MS, Math.max(prevEnd, snapMs(d.origStart + deltaMs, d.idx))));
    } else {
      cap.endMs = Math.round(Math.max(cap.startMs + MIN_CARD_MS, Math.min(nextStart, snapMs(d.origEnd + deltaMs, d.idx))));
    }
    onCaptionsChange(next, false);
  }

  function onEdgeUp() {
    if (!dragRef.current) return;
    dragRef.current = null;
    onCaptionsChange(captions.map((c) => ({ ...c })), true); // commit → push history
  }

  function setBrollBoundaryDraft(move: BrollBoundaryMove | null) {
    brollBoundaryDraftRef.current = move;
    setBrollBoundaryDraftState(move);
  }

  function onBrollBoundaryDown(e: React.PointerEvent, leftIndex: number) {
    if (!onBrollBoundaryChange) return;
    const left = baseBrollSpans.find((span) => span.index === leftIndex);
    if (!left) return;
    e.preventDefault();
    e.stopPropagation();
    brollBoundaryDragRef.current = {
      leftIndex,
      startX: e.clientX,
      originalBoundaryMs: left.endMs,
      windows: baseBrollSpans.map((span) => ({ ...span })),
    };
    setBrollBoundaryDraft(moveBrollBoundary(baseBrollSpans, leftIndex, left.endMs));
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onBrollBoundaryMove(e: React.PointerEvent) {
    const drag = brollBoundaryDragRef.current;
    if (!drag) return;
    const deltaMs = ((e.clientX - drag.startX) / pxPerSec) * 1_000;
    const targetMs = snapMs(drag.originalBoundaryMs + deltaMs, -1);
    setBrollBoundaryDraft(moveBrollBoundary(drag.windows, drag.leftIndex, targetMs));
  }

  function finishBrollBoundaryDrag(commit: boolean) {
    const drag = brollBoundaryDragRef.current;
    const move = brollBoundaryDraftRef.current;
    brollBoundaryDragRef.current = null;
    setBrollBoundaryDraft(null);
    if (
      commit
      && drag
      && move
      && Math.abs(move.boundaryMs - drag.originalBoundaryMs) > BROLL_TIMELINE_TOLERANCE_MS
    ) {
      onBrollBoundaryChange?.(drag.leftIndex, move.boundaryMs);
      seekTo(move.boundaryMs);
    }
  }

  function moveBrollBoundaryFromKeyboard(
    e: React.KeyboardEvent<HTMLButtonElement>,
    leftIndex: number,
    currentBoundaryMs: number,
  ) {
    if (!onBrollBoundaryChange || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    e.stopPropagation();
    const direction = e.key === "ArrowLeft" ? -1 : 1;
    const move = moveBrollBoundary(baseBrollSpans, leftIndex, currentBoundaryMs + direction * 500);
    if (
      !move
      || Math.abs(move.boundaryMs - currentBoundaryMs) <= BROLL_TIMELINE_TOLERANCE_MS
    ) return;
    onBrollBoundaryChange(leftIndex, move.boundaryMs);
    seekTo(move.boundaryMs);
  }

  function onHeadlineEdgeDown(e: React.PointerEvent) {
    if (!headlineHook?.enabled || !onHeadlineHookDurationChange) return;
    e.preventDefault();
    e.stopPropagation();
    headlineDragRef.current = { startX: e.clientX, originalDurationMs: headlineHook.durationMs };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onHeadlineEdgeMove(e: React.PointerEvent) {
    const drag = headlineDragRef.current;
    if (!drag || !onHeadlineHookDurationChange) return;
    const deltaMs = ((e.clientX - drag.startX) / pxPerSec) * 1_000;
    const maxMs = Math.min(MAX_HEADLINE_HOOK_DURATION_MS, Math.max(0, durMs - headlineStart));
    const minMs = Math.min(MIN_HEADLINE_HOOK_DURATION_MS, maxMs);
    onHeadlineHookDurationChange(Math.round(Math.min(maxMs, Math.max(minMs, drag.originalDurationMs + deltaMs)) / 100) * 100);
  }

  function onHeadlineEdgeUp() {
    headlineDragRef.current = null;
  }

  const trackLabel = (label: string, c: string, layer?: EditableEditorLayer) => {
    const enabled = layer ? layerVisibility[layer] : true;
    const available = layer ? layerAvailability[layer] : false;
    const disabled = layerControlsDisabled || !available;
    const unavailableTitle = layer === "avatar"
      ? avatarLayerUnavailableReason({ isUploadedPresenter, surface: "timeline" })
      : "เลเยอร์นี้ยังไม่พร้อมใช้งาน";
    return (
    <div className="flex shrink-0 items-center gap-1.5 pl-2" style={{ width: LABEL_W, fontSize: 10, color: color.textSecondary }}>
      <span className="h-[7px] w-[7px] rounded-full" style={{ background: c }} />
      <span>{label}</span>
      {layer && (
        <button
          type="button"
          data-layer-toggle={layer}
          className="timeline-layer-toggle ml-auto flex h-7 w-7 items-center justify-center rounded-md"
          aria-label={`${enabled ? "ปิด" : "เปิด"}เลเยอร์${label}`}
          aria-pressed={enabled}
          disabled={disabled}
          title={available
            ? `${enabled ? "ปิด" : "เปิด"}เลเยอร์${label}ใน Preview และไฟล์ส่งออก`
            : unavailableTitle}
          onClick={(event) => {
            event.stopPropagation();
            onLayerVisibilityChange(layer, !enabled);
          }}
        >
          {enabled ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
        </button>
      )}
    </div>
    );
  };

  const clipStyle = (c: string, isSelected = false): React.CSSProperties => ({
    position: "absolute", top: 3, bottom: 3, borderRadius: 6,
    background: isSelected ? themed("clip-selected", "rgb(139 92 246 / .14)") : withAlpha(c, "26"),
    border: `1px solid ${isSelected ? themed("clip-selected-border", "rgb(167 139 250 / .65)") : withAlpha(c, "59")}`,
    color: isSelected ? themed("clip-selected-text", "#b9a6ff") : withAlpha(c, "E6"),
    fontSize: 9.5, lineHeight: `${TRACK_H - 8}px`, padding: "0 6px",
    overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis",
    cursor: "pointer", userSelect: "none",
  });
  // M10: gradient เป็น "สัญญา" ว่าคลิปนี้จะเฟด — ต้องโผล่เฉพาะโหมดที่ composite route ใส่
  // fade จริง (avatarFadeApplies เช็คจาก avatarModel ที่ parent ส่งมา).
  // Integration (b): ปิดเลเยอร์อวตารแล้ว export สลับไปใช้ compositeBaseUrl (ไม่มีอวตาร →
  // ไม่มี fade เลย) — ปล่อย gradient ไว้ทั้งที่ track หรี่อยู่ = สัญญาที่ไฟล์จริงไม่ทำตาม
  // เหมือนกรณี cutaway เป๊ะ ๆ จึงใช้เงื่อนไขเดียวกัน: แสดงเฉพาะตอนเฟดเกิดจริง.
  const avatarFadeIndicated = avatarFadeApplies && layerVisibility.avatar;
  const avatarFadeTitle = avatarFadeIndicated ? "เฟดเข้า–ออกอัตโนมัติ" : undefined;
  const avatarFadeEdges = avatarFadeIndicated ? (
    <>
      <span
        data-avatar-fade-edge="in"
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-0 top-0"
        style={{
          width: `min(${Math.max(6, toPx(AVATAR_FADE_DURATION_SEC * 1000))}px, 35%)`,
          background: `linear-gradient(90deg, ${color.bgTimeline} 0%, transparent 100%)`,
        }}
      />
      <span
        data-avatar-fade-edge="out"
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 right-0 top-0"
        style={{
          width: `min(${Math.max(6, toPx(AVATAR_FADE_DURATION_SEC * 1000))}px, 35%)`,
          background: `linear-gradient(270deg, ${color.bgTimeline} 0%, transparent 100%)`,
        }}
      />
    </>
  ) : null;

  return (
    <div data-editor-timeline="" className="flex shrink-0 flex-col" style={{ height: (peaks && peaks.length > 0 ? 226 : 192) + (headlineHook?.enabled ? TRACK_H : 0), background: color.bgTimeline, borderTop: `1px solid ${color.cardBorder}` }}>
      {/* Transport 38px */}
      <div className="flex h-[38px] shrink-0 items-center gap-3 px-3" style={{ borderBottom: `1px solid ${color.cardBorder}` }}>
        <button onClick={togglePlay} className="flex h-[24px] w-[24px] items-center justify-center rounded-full" style={{ background: "rgba(255,255,255,.07)", border: `1px solid ${color.cardBorder}`, color: color.text, cursor: "pointer" }} aria-label="เล่น/หยุด">
          {playing && !videoRef.current?.paused ? <Pause size={11} /> : <Play size={11} style={{ marginLeft: 1 }} />}
        </button>
        <span style={{ font: `500 11px ${font.heading}`, color: color.textSecondary, fontVariantNumeric: "tabular-nums" }}>
          {fmt(timeMs)} / {fmt(durMs)}
        </span>
        <span className="flex-1" />
        <button onClick={onUndo} disabled={!canUndo} title="เลิกทำการแก้ซับ (Ctrl/⌘+Z)" className="flex items-center gap-1" style={{ background: "none", border: "none", color: canUndo ? color.textSecondary : color.textFaintest, cursor: canUndo ? "pointer" : "default", fontSize: 10.5 }}>
          <Undo2 size={12} /> เลิกทำ
        </button>
        <button onClick={onRedo} disabled={!canRedo} title="ทำซ้ำการแก้ซับ (Ctrl/⌘+Shift+Z)" className="flex items-center gap-1" style={{ background: "none", border: "none", color: canRedo ? color.textSecondary : color.textFaintest, cursor: canRedo ? "pointer" : "default", fontSize: 10.5 }}>
          <Redo2 size={12} /> ทำซ้ำ
        </button>
        <button onClick={() => setSnap(!snap)} title="Snap กับจังหวะเสียง" className="flex items-center gap-1" style={{ background: "none", border: "none", color: snap ? color.primary300 : color.textFaintest, cursor: "pointer", fontSize: 10.5 }}>
          <Magnet size={12} /> {newLook ? "ดูดติดขอบ" : "Snap"}
        </button>
        <div className="flex items-center gap-1">
          <button onClick={() => setPxPerSec((z) => Math.max(10, z - 6))} style={{ background: "none", border: "none", color: color.textSecondary, cursor: "pointer" }} aria-label="ซูมออก"><ZoomOut size={13} /></button>
          <button onClick={() => setPxPerSec((z) => Math.min(60, z + 6))} style={{ background: "none", border: "none", color: color.textSecondary, cursor: "pointer" }} aria-label="ซูมเข้า"><ZoomIn size={13} /></button>
        </div>
      </div>

      {/* Tracks — scrub ได้ทั้งพื้น: กด/ลากที่ว่างตรงไหนก็ได้ = ย้าย playhead (ไม่ใช่แค่
          แถบ ruler 24px — บั๊ก QA 07-04 "เส้นขาวกดยากมาก") · คลิป/ขอบซับ (data-clip/
          data-edge) ยังทำงานเดิมของมัน */}
      <div ref={scrollRef} className="flex-1 overflow-x-auto overflow-y-hidden">
        <div
          className="relative"
          style={{ width: widthPx + LABEL_W + 16, minWidth: "100%" }}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest("[data-clip],[data-edge],[data-layer-toggle]")) return;
            scrubbingRef.current = true;
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            seekTo(((e.clientX - rect.left - LABEL_W) / pxPerSec) * 1000);
          }}
          onPointerMove={(e) => {
            if (!scrubbingRef.current) return;
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            seekTo(((e.clientX - rect.left - LABEL_W) / pxPerSec) * 1000);
          }}
          onPointerUp={(e) => {
            if (scrubbingRef.current) {
              scrubbingRef.current = false;
              try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch {}
            }
            flushPendingSeek(); // ปล่อยนิ้ว = วิดีโอต้องจบที่ตำแหน่งสุดท้ายเสมอ
          }}
          onPointerCancel={() => { scrubbingRef.current = false; flushPendingSeek(); }}
        >
          {/* ruler */}
          <div className="relative h-[24px] cursor-ew-resize" style={{ marginLeft: LABEL_W, touchAction: "none" }}>
            {Array.from({ length: Math.floor(durMs / 1000) + 1 }, (_, s) => s).filter((s) => s % (pxPerSec < 18 ? 5 : 1) === 0).map((s) => (
              <span key={s} className="absolute top-0 select-none" style={{ left: toPx(s * 1000), fontSize: 8, color: color.textFaintest }}>
                {fmt(s * 1000)}
              </span>
            ))}
          </div>

          {/* อวตาร — บล็อกตามโหมดจริง (เดิม hardcode "พิธีกรเปิด 5s" เสมอ แม้เลือกทั้งคลิป
              — บั๊ก QA 07-04): full = เต็มคลิป · bookend = หัว · bookend-both = หัว+ท้าย ·
              งานเก่าไม่มีโหมด = เต็มคลิปแบบไม่ระบุ */}
          {hasAvatar && (
            <div className="relative flex items-center" style={{ height: TRACK_H }}>
              {trackLabel("อวตาร", color.trackAvatar, "avatar")}
              <div className="relative flex-1" style={{ height: TRACK_H, opacity: layerVisibility.avatar ? 1 : 0.35 }}>
                {avatarMode === "bookend" || avatarMode === "bookend-both" ? (
                  <>
                    <div data-clip title={avatarFadeTitle} style={{ ...clipStyle(color.trackAvatar), left: 0, width: Math.max(24, toPx(avatarIntroMs)) }} onClick={() => seekTo(0)}>
                      พิธีกรเปิด {Math.round(avatarIntroMs / 1000)}s
                      {avatarFadeEdges}
                    </div>
                    {avatarMode === "bookend-both" && (
                      <div data-clip title={avatarFadeTitle} style={{ ...clipStyle(color.trackAvatar), left: toPx(Math.max(0, durMs - avatarTailMs)), width: Math.max(24, toPx(Math.min(avatarTailMs, durMs))) }} onClick={() => seekTo(Math.max(0, durMs - avatarTailMs))}>
                        พิธีกรปิด {Math.round(avatarTailMs / 1000)}s
                        {avatarFadeEdges}
                      </div>
                    )}
                  </>
                ) : (
                  <div data-clip title={avatarFadeTitle} style={{ ...clipStyle(color.trackAvatar), left: 0, width: Math.max(24, toPx(durMs) - 2) }} onClick={() => seekTo(0)}>
                    {avatarMode === "full" ? "พิธีกรทั้งคลิป" : "พิธีกร"}
                    {avatarFadeEdges}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* บีโรล */}
          <div className="relative flex items-center" style={{ height: TRACK_H }}>
            {trackLabel(newLook ? "ภาพประกอบ" : "บีโรล", color.trackBroll)}
            <div className="relative flex-1" style={{ height: TRACK_H }}>
              {brollSpans.map((s, i) => {
                const enabled = !disabledWindowIndices?.has(s.index);
                const isSelectedWindow = selectedWindowIndex != null && selectedWindowIndex === s.index;
                const next = brollSpans[i + 1];
                const canResizeBoundary = Boolean(
                  onBrollBoundaryChange
                  && next
                  && Math.abs(s.endMs - next.startMs) <= BROLL_TIMELINE_TOLERANCE_MS,
                );
                return (
                  <div
                    key={i}
                    data-clip
                    data-selected-broll-window={isSelectedWindow ? "true" : undefined}
                    style={{
                      ...clipStyle(color.trackBroll),
                      left: toPx(s.startMs),
                      width: Math.max(14, toPx(s.endMs - s.startMs) - 2),
                      borderStyle: enabled ? "solid" : "dashed",
                      opacity: enabled ? 1 : 0.52,
                      // Selected-window outline — separate channel from the border (which
                      // already carries solid/dashed enabled state) and the edited dot, so
                      // it reads on filled, empty-placeholder and disabled windows alike.
                      outline: isSelectedWindow ? `2px solid ${color.primary500}` : "none",
                      outlineOffset: 1,
                    }}
                    onClick={() => {
                      seekTo(s.startMs);
                      onSelectBrollWindow?.(s.index);
                    }}
                    title={enabled ? s.label : `ปิด B-roll · ${s.label}`}
                    aria-label={enabled ? s.label : `ปิด B-roll ${s.label}`}
                  >
                    {brollTimelineLabel({ enabled, label: s.label, src: s.src })}
                    {editedWindowIndices?.has(s.index) && (
                      <span
                        aria-hidden
                        className="absolute"
                        style={{ top: 2, right: 2, width: 6, height: 6, borderRadius: "50%", background: color.primary300 }}
                      />
                    )}
                    {canResizeBoundary && (
                      <button
                        type="button"
                        data-edge
                        aria-label={`ปรับจังหวะตัดหลัง ${s.label} ตอน ${fmt(s.endMs)}`}
                        title="ลากเพื่อปรับจังหวะตัด · แต่ละช่วงอย่างน้อย 1 วินาที"
                        onPointerDown={(event) => onBrollBoundaryDown(event, s.index)}
                        onPointerMove={onBrollBoundaryMove}
                        onPointerUp={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          finishBrollBoundaryDrag(true);
                        }}
                        onPointerCancel={(event) => {
                          event.stopPropagation();
                          finishBrollBoundaryDrag(false);
                        }}
                        onKeyDown={(event) => moveBrollBoundaryFromKeyboard(event, s.index, s.endMs)}
                        onClick={(event) => event.stopPropagation()}
                        className="absolute bottom-0 right-0 top-0 w-[10px] cursor-col-resize"
                        style={{
                          padding: 0,
                          border: 0,
                          borderRight: `2px solid ${color.primary300}`,
                          background: themed("tint", "rgb(167 139 250 / .14)"),
                          touchAction: "none",
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* เสียงพูด (waveform) — วางติดเหนือซับเพื่อเทียบขอบกับจังหวะเสียงได้ทันที */}
          {peaks && peaks.length > 0 && (
            <div className="relative flex items-center" style={{ height: 34 }}>
              {trackLabel("เสียงพูด", color.trackVoice)}
              <div className="relative flex-1 overflow-hidden" style={{ height: 34 }}>
                <div className="absolute left-0 top-0">
                  <WaveformCanvas peaks={peaks} width={Math.max(1, Math.round(toPx(waveMs)))} height={34} color={`${color.trackVoice}66`} />
                </div>
              </div>
            </div>
          )}

          {/* พาดหัวเปิด — ขอบขวาลากเพื่อกำหนดจุดที่พาดหัวจบ/ซับเริ่มแสดง */}
          {headlineHook?.enabled && (
            <div className="relative flex items-center" style={{ height: TRACK_H }}>
              {trackLabel("พาดหัว", color.trackHook)}
              <div
                className="relative flex-1"
                style={{ height: TRACK_H }}
                onPointerMove={onHeadlineEdgeMove}
                onPointerUp={onHeadlineEdgeUp}
                onPointerCancel={onHeadlineEdgeUp}
              >
                <div
                  data-clip
                  style={{
                    ...clipStyle(color.trackHook),
                    left: toPx(headlineStart),
                    width: Math.max(24, toPx(headlineHook.durationMs) - 2),
                    paddingRight: 13,
                  }}
                  onClick={() => seekTo(headlineStart)}
                  title={`พาดหัว ${Math.round(headlineHook.durationMs / 100) / 10} วินาที`}
                >
                  {headlineHook.headline}
                  <span
                    data-edge
                    onPointerDown={onHeadlineEdgeDown}
                    className="absolute bottom-0 right-0 top-0 w-[9px] cursor-ew-resize"
                    style={{ borderRight: `2px solid ${color.trackHook}` }}
                    aria-label="ลากเพื่อปรับระยะเวลาพาดหัว"
                  />
                </div>
              </div>
            </div>
          )}

          {/* ซับไทย — แก้ได้ */}
          <div className="relative flex items-center" style={{ height: TRACK_H }}>
            {trackLabel("ซับไทย", color.trackSub, "subtitles")}
            <div className="relative flex-1" style={{ height: TRACK_H, opacity: layerVisibility.subtitles ? 1 : 0.35 }} onPointerMove={onEdgeMove} onPointerUp={onEdgeUp}>
              {headlineHook?.enabled && (
                <div
                  className="pointer-events-none absolute bottom-[3px] top-[3px] z-10"
                  style={{
                    left: toPx(headlineStart),
                    width: Math.max(0, toPx(headlineHook.durationMs)),
                    borderRadius: 5,
                    borderRight: `1px dashed ${color.trackHook}99`,
                    background: "repeating-linear-gradient(135deg,rgba(249,115,22,.08) 0 4px,rgba(249,115,22,.02) 4px 8px)",
                  }}
                  title="ช่วงนี้ซับถูกซ่อนใต้พาดหัว"
                />
              )}
              {captions.map((c, i) => (
                <div
                  key={i}
                  data-clip
                  style={{ ...clipStyle(color.trackSub, i === selected), left: toPx(c.startMs), width: Math.max(14, toPx(c.endMs - c.startMs) - 2) }}
                  onClick={(event) => {
                    // A pointer sequence that starts on a timing handle can still
                    // synthesize a click on the parent clip after release. Keep
                    // resize selection separate from the text-edit action.
                    if ((event.target as HTMLElement).closest("[data-edge]")) return;
                    setPlaying(false);
                    onEditCaption(i);
                    seekTo(c.startMs + 10);
                  }}
                  title={c.text}
                >
                  {/* ขอบลากซ้าย/ขวา */}
                  <span data-edge onPointerDown={(e) => onEdgeDown(e, i, "l")} className="absolute bottom-0 left-0 top-0 w-[6px] cursor-ew-resize" style={{ borderLeft: i === selected ? `2px solid ${color.primary300}` : undefined }} />
                  {c.text}
                  <span data-edge onPointerDown={(e) => onEdgeDown(e, i, "r")} className="absolute bottom-0 right-0 top-0 w-[6px] cursor-ew-resize" style={{ borderRight: i === selected ? `2px solid ${color.primary300}` : undefined }} />
                </div>
              ))}
            </div>
          </div>

          {/* เพลง */}
          {(musicChange ? musicChange.present : !!bgmFile) && (
            <div className="relative flex items-center" style={{ height: TRACK_H }}>
              {trackLabel("เพลง", color.trackMusic)}
              <div className="relative flex-1" style={{ height: TRACK_H }}>
                <div data-clip style={{ ...clipStyle(color.trackMusic), left: 0, width: Math.max(24, toPx(durMs) - 2) }} onClick={() => seekTo(0)}>
                  {musicChange?.label ?? "♪ ลดเสียงใต้เสียงพูดอัตโนมัติ"}
                </div>
              </div>
            </div>
          )}

          {/* Playhead */}
          <div className="pointer-events-none absolute bottom-0 top-[24px]" style={{ left: LABEL_W + toPx(timeMs) }}>
            <div className="h-full w-[1px]" style={{ background: "#fff" }} />
            <div style={{ position: "absolute", top: -1, left: -4, width: 9, height: 8, background: "#fff", clipPath: "polygon(0 0, 100% 0, 100% 55%, 50% 100%, 0 55%)" }} />
          </div>
        </div>
      </div>
      <style>{`
        .timeline-layer-toggle {
          color: ${color.textFaint};
          background: transparent;
          border: 1px solid transparent;
          cursor: pointer;
        }
        .timeline-layer-toggle[aria-pressed="false"] {
          color: ${color.warning};
          background: rgba(251,191,36,.08);
          border-color: rgba(251,191,36,.2);
        }
        .timeline-layer-toggle:disabled {
          cursor: not-allowed;
          opacity: .35;
        }
        .timeline-layer-toggle:focus-visible {
          outline: 2px solid ${color.primary300};
          outline-offset: 2px;
        }
        @media (hover: hover) {
          .timeline-layer-toggle:not(:disabled):hover {
            color: ${color.text};
            background: rgba(255,255,255,.07);
            border-color: ${color.cardBorder};
          }
        }
      `}</style>
    </div>
  );
}
