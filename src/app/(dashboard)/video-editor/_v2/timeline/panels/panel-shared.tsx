"use client";

import { useKeyDrag } from "../use-key-drag";
/**
 * Shared helpers for the three look panels (StylePanel, SubtitlePanel, HeadlinePanel):
 * - Real clip frame background extraction (1 shared video->canvas frame when the active strip is a video)
 * - Real miniature clip & band preview scaling around `renderSubEl` and `HeadlineHookView`
 *   (measures both tile box and rendered content box so text is never cut off at any width/state)
 * - Accessible toggle switch, slider and color-picker with drag transactions, and saved-looks shelf
 */
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { KitIcon } from "@/components/create/kit";
import type { HeadlineHookConfig } from "@/lib/headline-hook";
import { HeadlineHookView } from "@/remotion/HeadlineHookView";
import { renderSubEl } from "../../../_components/subtitle-renderer";
import type { SubPreset, SubTextEffect } from "../../../_components/types";
import { resolveV2FontWeight, type V2SubConfig } from "../../subtitle-style";
import type { Able, FilmStrip, SavedLooks, TimelineEditorModel } from "../types";

// ── Virtual 360px canvas scale (1/3 of 1080×1920) ──────────────────────────
const VIRTUAL_WIDTH = 360;
const VIRTUAL_HEIGHT = 640;
const VIRTUAL_SCALE = VIRTUAL_WIDTH / 1080;

// ── Video frame cache (shared across tiles, never leaks <video>) ───────────
const frameCache = new Map<string, string>();
const frameInflight = new Map<string, Promise<string | null>>();

function captureVideoFrame(src: string, startSec: number): Promise<string | null> {
  const key = `${src}#${Math.round(startSec * 10)}`;
  const hit = frameCache.get(key);
  if (hit) return Promise.resolve(hit);
  const existing = frameInflight.get(key);
  if (existing) return existing;

  const task = new Promise<string | null>((resolve) => {
    if (typeof document === "undefined") return resolve(null);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.crossOrigin = "anonymous";
    let settled = false;
    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      if (result) frameCache.set(key, result);
      frameInflight.delete(key);
      resolve(result);
    };
    const draw = () => {
      try {
        if (!video.videoWidth || !video.videoHeight) return finish(null);
        const w = 180;
        const h = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * w));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return finish(null);
        ctx.drawImage(video, 0, 0, w, h);
        finish(canvas.toDataURL("image/jpeg", 0.72));
      } catch {
        finish(null);
      }
    };
    const timer = setTimeout(() => finish(null), 4_000);
    video.addEventListener("error", () => finish(null), { once: true });
    video.addEventListener(
      "loadeddata",
      () => {
        if (startSec > 0.05 && Number.isFinite(video.duration) && startSec < video.duration) {
          video.addEventListener("seeked", draw, { once: true });
          video.currentTime = startSec;
        } else {
          draw();
        }
      },
      { once: true },
    );
    video.src = src;
  });

  frameInflight.set(key, task);
  return task;
}

/** Pick a representative clip frame (image URL) for sample tiles without subscribing to 60fps playback. */
export function useClipSampleBackdrop(model: TimelineEditorModel): string | null {
  const strip: FilmStrip | null = useMemo(() => {
    const pics = model.rows.pictures.cards;
    if (model.selection?.row === "pictures") {
      const picked = pics.find((card) => card.id === model.selection!.id);
      if (picked?.strip) return picked.strip;
    }
    if (model.selection?.row === "captions") {
      const cap = model.rows.captions.cards.find((card) => card.id === model.selection!.id);
      if (cap?.picture) return { src: cap.picture.src, still: cap.picture.still, startSec: cap.picture.atSec ?? 0 };
    }
    const stillPic = pics.find((card) => card.strip?.still)?.strip;
    return pics.find((card) => card.strip)?.strip ?? stillPic ?? null;
  }, [model.rows.pictures.cards, model.rows.captions.cards, model.selection]);

  const fallbackStill = useMemo(
    () => model.rows.pictures.cards.find((card) => card.strip?.still)?.strip?.src ?? null,
    [model.rows.pictures.cards],
  );

  const [captured, setCaptured] = useState<{ key: string; url: string } | null>(null);
  const stripKey = strip ? `${strip.src}#${Math.round(strip.startSec * 10)}` : "";

  useEffect(() => {
    if (!strip || strip.still || frameCache.has(stripKey)) return;
    let alive = true;
    void captureVideoFrame(strip.src, strip.startSec).then((url) => {
      if (alive && url) setCaptured({ key: stripKey, url });
    });
    return () => {
      alive = false;
    };
  }, [strip, stripKey]);

  if (!strip) return null;
  if (strip.still) return strip.src;
  const cached = frameCache.get(stripKey);
  if (cached) return cached;
  if (captured?.key === stripKey) return captured.url;
  return fallbackStill;
}

/** Pick a representative caption phrase for sample tiles (never reads commandPreview). */
export function sampleCaptionText(model: TimelineEditorModel): string {
  const captions = model.words.captions;
  if (model.selection?.row === "captions") {
    const picked = model.rows.captions.cards.find((card) => card.id === model.selection!.id);
    if (picked?.text.trim()) {
      const text = picked.text.trim();
      if (text.length >= 6) return text;
      const start = Math.max(0, picked.index - 1);
      const joined = captions.slice(start, start + 3).map((cap) => cap.text.trim()).filter(Boolean).join(" ");
      if (joined.length >= 6) return joined;
      return text;
    }
  }
  const meaningful = captions.find((cap) => cap.text.trim().length >= 6);
  if (meaningful) return meaningful.text.trim();
  const joined = captions.slice(0, 3).map((cap) => cap.text.trim()).filter(Boolean).join(" ");
  return joined || "ข้อความซับตัวอย่าง";
}

/** Multi-word phrase from the clip for illustrating "คำต่อแผ่น" (1 word vs 2 vs 3 vs 4 vs sentence). */
export function sampleSentenceText(model: TimelineEditorModel): string {
  const base = sampleCaptionText(model);
  if (base.length >= 16) return base;
  const joined = model.words.captions.slice(0, 4).map((cap) => cap.text.trim()).filter(Boolean).join(" ");
  return joined.length > base.length ? joined : base;
}

/** Pick the representative headline text for sample tiles. */
export function sampleHeadlineText(model: TimelineEditorModel): { headline: string; subheadline?: string } {
  const headline = model.headline.value.headline.trim();
  const subheadline = model.headline.value.subheadline?.trim() || undefined;
  if (headline) return { headline, subheadline };
  return { headline: sampleCaptionText(model), subheadline };
}

/** Format whole milliseconds as `m:ss`. */
export function formatMinSec(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1_000));
  return `${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, "0")}`;
}

// ── Measuring helpers for real scaled previews ─────────────────────────────

function useBoxSize() {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [size, setSize] = useState({ width: 120, height: 80 });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      if (width > 0 && height > 0) {
        setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, size };
}

/**
 * Measure the unscaled layout dimensions of a virtual preview block and compute the scale
 * that fits strictly inside both the tile's width and height (never clipping top/bottom/sides).
 */
function useFitScale({
  boxWidth,
  boxHeight,
  padX = 8,
  padY = 8,
  maxZoom = 1.24,
  depKey,
}: {
  boxWidth: number;
  boxHeight: number;
  padX?: number;
  padY?: number;
  maxZoom?: number;
  depKey: string;
}) {
  const contentRef = useRef<HTMLSpanElement | null>(null);
  const [natural, setNatural] = useState({ width: VIRTUAL_WIDTH, height: 110 });

  useLayoutEffect(() => {
    const node = contentRef.current;
    if (!node) return;
    const measure = () => {
      // offsetWidth/Height and scrollWidth/Height are pre-transform layout dimensions
      const width = Math.max(node.offsetWidth, node.scrollWidth);
      const height = Math.max(node.offsetHeight, node.scrollHeight);
      if (width > 0 && height > 0) {
        setNatural((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [depKey]);

  const availW = Math.max(16, boxWidth - padX);
  const availH = Math.max(16, boxHeight - padY);
  const fitW = availW / Math.max(1, natural.width);
  const fitH = availH / Math.max(1, natural.height);
  const cap = (boxWidth / VIRTUAL_WIDTH) * maxZoom;
  const scale = Math.max(0.05, Math.min(fitW, fitH, cap));

  return { contentRef, scale };
}

// ── Equality helpers for React.memo on sample previews ─────────────────────

function sameSubLook(a: V2SubConfig, b: V2SubConfig): boolean {
  return (
    a.preset === b.preset
    && a.effect === b.effect
    && a.fontFamily === b.fontFamily
    && a.bold === b.bold
    && a.fontWeight === b.fontWeight
    && a.fontSize === b.fontSize
    && a.textColor === b.textColor
    && a.accentColor === b.accentColor
    && a.shadow === b.shadow
    && a.outline === b.outline
    && a.outlineSize === b.outlineSize
    && a.verticalPos === b.verticalPos
    && a.highlightKeywords === b.highlightKeywords
    && a.look === b.look
  );
}

function sameHeadlineVisual(a: HeadlineHookConfig | null | undefined, b: HeadlineHookConfig | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.enabled === b.enabled
    && a.headline === b.headline
    && a.subheadline === b.subheadline
    && a.preset === b.preset
    && a.artDirection === b.artDirection
    && a.topPercent === b.topPercent
    && a.anchor === b.anchor
    && a.offsetPercent === b.offsetPercent
    && a.fontFamily === b.fontFamily
    && a.fontSize === b.fontSize
    && a.fontWeight === b.fontWeight
    && a.subheadlineFontSize === b.subheadlineFontSize
    && a.look === b.look
    && a.leadText === b.leadText
    && a.accent === b.accent
    && a.paperInk === b.paperInk
    && a.shade === b.shade
  );
}

// ── Real Scaled Sample Preview Wrappers (memoized) ─────────────────────────

type MiniClipSampleProps = {
  backdrop: string | null;
  subtitleLook: V2SubConfig;
  subtitleText: string;
  textColor?: string;
  accentColor?: string;
  headline?: HeadlineHookConfig | null;
  showHeadline?: boolean;
  showSubtitle?: boolean;
  fallbackPalette?: readonly [string, string, string];
};

/**
 * Full 9:16 miniature clip preview drawn by real `HeadlineHookView` and `renderSubEl`.
 * Marked with `data-te-sample=""` and `aria-hidden="true"` because it renders scaled customer clip content.
 */
export const MiniClipSample = memo(
  function MiniClipSample({
    backdrop,
    subtitleLook,
    subtitleText,
    textColor,
    accentColor,
    headline,
    showHeadline = true,
    showSubtitle = true,
    fallbackPalette,
  }: MiniClipSampleProps) {
    const { ref, size } = useBoxSize();
    const scale = Math.min(size.width / VIRTUAL_WIDTH, size.height / VIRTUAL_HEIGHT);
    const subTextColor = textColor ?? subtitleLook.textColor;
    const subAccentColor = accentColor ?? subtitleLook.accentColor;

    return (
      <span
        ref={ref}
        className="te-lk-stage"
        data-te-sample=""
        aria-hidden="true"
        style={
          !backdrop && fallbackPalette
            ? { background: `linear-gradient(160deg, ${fallbackPalette[0]}, ${fallbackPalette[1]} 75%)` }
            : undefined
        }
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {backdrop && <img src={backdrop} alt="" className="te-lk-bg-img" />}
        <span className="te-lk-bg-scrim" />
        <span
          className="te-lk-virtual"
          style={{
            height: VIRTUAL_HEIGHT,
            transform: `translateX(-50%) scale(${scale})`,
          }}
        >
          {showHeadline && headline && headline.headline.trim() && (
            <span
              style={{
                position: "absolute",
                left: "6%",
                right: "6%",
                top: `${headline.topPercent}%`,
                transform: "translateY(-50%)",
              }}
            >
              <HeadlineHookView hook={headline} frameScale={VIRTUAL_SCALE} />
            </span>
          )}
          {showSubtitle && (
            <span
              style={{
                position: "absolute",
                left: "4%",
                right: "4%",
                top: `${subtitleLook.verticalPos}%`,
                transform: "translateY(-50%)",
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                textAlign: "center",
              }}
            >
              {renderSubEl(
                subtitleText,
                subTextColor,
                subAccentColor,
                false,
                subtitleLook.preset as SubPreset,
                subtitleLook.fontFamily,
                subtitleLook.fontSize,
                resolveV2FontWeight(subtitleLook),
                VIRTUAL_SCALE,
                subtitleLook.effect as SubTextEffect,
                15,
                30,
                subtitleLook.shadow,
                subtitleLook.outline,
                subtitleLook.outlineSize,
                Boolean(subtitleLook.highlightKeywords),
                undefined,
                undefined,
                subtitleLook.look,
              )}
            </span>
          )}
        </span>
      </span>
    );
  },
  (prev, next) =>
    prev.backdrop === next.backdrop
    && prev.subtitleText === next.subtitleText
    && prev.textColor === next.textColor
    && prev.accentColor === next.accentColor
    && prev.showHeadline === next.showHeadline
    && prev.showSubtitle === next.showSubtitle
    && prev.fallbackPalette === next.fallbackPalette
    && sameSubLook(prev.subtitleLook, next.subtitleLook)
    && sameHeadlineVisual(prev.headline, next.headline),
);

type SubtitleBandSampleProps = {
  backdrop: string | null;
  look: V2SubConfig;
  text: string;
  textColor?: string;
  accentColor?: string;
  frame?: number;
  zoom?: number;
  iconPath?: string;
};

/**
 * Cropped band preview for a subtitle look, weight, card length, or effect — drawn by real `renderSubEl`.
 * Scales by the smaller of available width and height so letters never overflow the tile.
 */
export const SubtitleBandSample = memo(
  function SubtitleBandSample({
    backdrop,
    look,
    text,
    textColor,
    accentColor,
    frame = 15,
    zoom = 1.05,
    iconPath,
  }: SubtitleBandSampleProps) {
    const { ref, size } = useBoxSize();
    const depKey = `${text}|${look.preset}|${look.effect}|${look.fontFamily}|${look.fontSize}|${look.fontWeight ?? look.bold}|${look.outline}|${look.outlineSize}|${look.look ?? ""}`;
    const { contentRef, scale } = useFitScale({
      boxWidth: size.width,
      boxHeight: size.height,
      padX: 10,
      padY: iconPath ? 26 : 10,
      maxZoom: zoom,
      depKey,
    });
    const subColor = textColor ?? look.textColor;
    const subAccent = accentColor ?? look.accentColor;

    return (
      <span ref={ref} className="te-lk-stage" data-te-sample="" aria-hidden="true">
        {backdrop && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={backdrop}
            alt=""
            className="te-lk-bg-img"
            style={{ objectPosition: `50% ${Math.max(15, Math.min(85, look.verticalPos))}%` }}
          />
        )}
        <span className="te-lk-bg-scrim" />
        <span
          ref={contentRef}
          className="te-lk-virtual-fit"
          style={{
            top: iconPath ? "38%" : "50%",
            transform: `translate(-50%, -50%) scale(${scale})`,
          }}
        >
          {renderSubEl(
            text,
            subColor,
            subAccent,
            false,
            look.preset as SubPreset,
            look.fontFamily,
            Math.min(look.fontSize, 84),
            resolveV2FontWeight(look),
            VIRTUAL_SCALE,
            look.effect as SubTextEffect,
            frame,
            30,
            look.shadow,
            look.outline,
            look.outlineSize,
            Boolean(look.highlightKeywords),
            undefined,
            undefined,
            look.look,
          )}
        </span>
        {iconPath && (
          <svg className="te-lk-fx-mark" viewBox="0 0 24 24" aria-hidden="true">
            <path d={iconPath} stroke="#14110e" strokeWidth="3" paintOrder="stroke" />
          </svg>
        )}
      </span>
    );
  },
  (prev, next) =>
    prev.backdrop === next.backdrop
    && prev.text === next.text
    && prev.textColor === next.textColor
    && prev.accentColor === next.accentColor
    && prev.frame === next.frame
    && prev.zoom === next.zoom
    && prev.iconPath === next.iconPath
    && sameSubLook(prev.look, next.look),
);

type HeadlineBandSampleProps = {
  backdrop: string | null;
  hook: HeadlineHookConfig;
};

/**
 * Cropped band preview for a headline preset or art direction — drawn by real `HeadlineHookView`.
 * Scales by the smaller of available width and height so two-line headlines never clip at any viewport.
 */
export const HeadlineBandSample = memo(
  function HeadlineBandSample({ backdrop, hook }: HeadlineBandSampleProps) {
    const { ref, size } = useBoxSize();
    const depKey = `${hook.headline}|${hook.subheadline ?? ""}|${hook.preset}|${hook.artDirection ?? ""}|${hook.fontFamily ?? ""}|${hook.fontSize ?? ""}|${hook.subheadlineFontSize ?? ""}|${hook.fontWeight ?? ""}|${hook.look ?? ""}`;
    const { contentRef, scale } = useFitScale({
      boxWidth: size.width,
      boxHeight: size.height,
      padX: 10,
      padY: 10,
      maxZoom: 1.24,
      depKey,
    });

    return (
      <span ref={ref} className="te-lk-stage" data-te-sample="" aria-hidden="true">
        {backdrop && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={backdrop}
            alt=""
            className="te-lk-bg-img"
            style={{ objectPosition: "50% 25%" }}
          />
        )}
        <span className="te-lk-bg-scrim" />
        <span
          ref={contentRef}
          className="te-lk-virtual-fit te-lk-virtual-head"
          style={{
            transform: `translate(-50%, -50%) scale(${scale})`,
          }}
        >
          <HeadlineHookView hook={hook} frameScale={VIRTUAL_SCALE} />
        </span>
      </span>
    );
  },
  (prev, next) => prev.backdrop === next.backdrop && sameHeadlineVisual(prev.hook, next.hook),
);

// ── Accessible Switch (reachable even when off-limits, says why) ───────────

export function PanelSwitch({
  label,
  checked,
  able,
  onToggle,
  onBlocked,
  hint,
  testId,
}: {
  label: string;
  checked: boolean;
  able?: Able;
  onToggle: (next: boolean) => void;
  onBlocked?: (reason: string) => void;
  hint?: string | null;
  testId?: string;
}) {
  const blocked = able && !able.available;
  return (
    <div className="te-lk-row-between">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-disabled={blocked || undefined}
        data-te-control={testId}
        className="te-lk-sw-btn"
        onClick={() => {
          if (blocked) onBlocked?.(able.reason);
          else onToggle(!checked);
        }}
      >
        <span>{label}</span>
        <span className="te-lk-sw-track" aria-hidden="true" />
      </button>
      {hint && <span className="te-lk-quiet">{hint}</span>}
    </div>
  );
}

// ── Slider with drag.start / drag.commit transactions (unmount-safe) ───────

export function DragSlider({
  label,
  min,
  max,
  step = 1,
  value,
  onChange,
  drag,
  leftMark,
  rightMark,
  testId,
}: {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (next: number) => void;
  drag: TimelineEditorModel["drag"];
  leftMark?: ReactNode;
  rightMark?: ReactNode;
  testId?: string;
}) {
  const startKey = useKeyDrag(drag);
  const dragging = useRef(false);
  const dragRef = useRef(drag);
  useEffect(() => {
    dragRef.current = drag;
  }, [drag]);
  useEffect(
    () => () => {
      if (dragging.current) {
        dragging.current = false;
        dragRef.current.commit();
      }
    },
    [],
  );

  const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;

  const endDrag = () => {
    if (!dragging.current) return;
    dragging.current = false;
    dragRef.current.commit();
  };

  return (
    <div className="te-lk-slider-row">
      {leftMark}
      <input
        type="range"
        className="te-lk-range"
        aria-label={label}
        data-te-control={testId}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ "--v": `${pct}%` } as React.CSSProperties}
        onPointerDown={() => {
          dragging.current = true;
          dragRef.current.start();
        }}
        onKeyDown={startKey}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onBlur={endDrag}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      {rightMark}
    </div>
  );
}

// ── Custom Color Picker with single-step drag transaction (unmount-safe) ───

export function ColorPickerSwatch({
  value,
  active,
  locked,
  lockedReason,
  label,
  testId,
  drag,
  onSelect,
  say,
}: {
  value: string;
  active: boolean;
  locked: boolean;
  lockedReason: string;
  label: string;
  testId: string;
  drag: TimelineEditorModel["drag"];
  onSelect: (hex: string) => void;
  say: (words: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dragging = useRef(false);
  const dragRef = useRef(drag);
  useEffect(() => {
    dragRef.current = drag;
  }, [drag]);

  const commit = () => {
    if (!dragging.current) return;
    dragging.current = false;
    dragRef.current.commit();
  };

  useEffect(() => {
    const node = inputRef.current;
    if (!node) return;
    const onNativeEnd = () => commit();
    node.addEventListener("change", onNativeEnd);
    node.addEventListener("cancel", onNativeEnd);
    return () => {
      node.removeEventListener("change", onNativeEnd);
      node.removeEventListener("cancel", onNativeEnd);
      if (dragging.current) {
        dragging.current = false;
        dragRef.current.commit();
      }
    };
  }, []);

  return (
    <label
      className="te-lk-swatch-custom"
      data-active={active ? "true" : undefined}
      data-disabled={locked ? "true" : undefined}
      title={label}
    >
      <input
        ref={inputRef}
        type="color"
        aria-label={label}
        aria-disabled={locked || undefined}
        data-te-control={testId}
        value={value}
        onClick={(event) => {
          if (locked) {
            event.preventDefault();
            say(lockedReason);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") commit();
        }}
        onBlur={commit}
        onChange={(event) => {
          if (locked) {
            say(lockedReason);
            return;
          }
          if (!dragging.current) {
            dragging.current = true;
            dragRef.current.start();
          }
          onSelect(event.target.value);
        }}
      />
    </label>
  );
}

// ── Auto-growing Textarea (field-sizing: content + scrollHeight fallback) ──

/**
 * Single-row-by-default textarea that grows with wrapped/multi-line text up to CSS `max-height` (~4 rows),
 * then scrolls. Uses native `field-sizing: content` when supported & active, and falls back to measuring
 * `scrollHeight` on value, width, and font changes for browsers without `field-sizing`.
 */
export const AutoGrowTextarea = forwardRef<
  HTMLTextAreaElement,
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "rows"> & { value: string }
>(function AutoGrowTextarea({ value, ...rest }, forwardedRef) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  const setRefs = useCallback(
    (node: HTMLTextAreaElement | null) => {
      localRef.current = node;
      if (typeof forwardedRef === "function") forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    },
    [forwardedRef],
  );

  const syncHeight = useCallback(() => {
    const el = localRef.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const nativeFieldSizing =
      typeof CSS !== "undefined"
      && typeof CSS.supports === "function"
      && CSS.supports("field-sizing", "content")
      && cs.getPropertyValue("field-sizing").trim() === "content";
    if (nativeFieldSizing) {
      if (el.style.height) el.style.height = "";
      return;
    }
    const borderY = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    const minH = parseFloat(cs.minHeight) || 0;
    const maxH = parseFloat(cs.maxHeight);
    el.style.height = "auto";
    const needed = Math.ceil(el.scrollHeight + borderY);
    const clamped = Number.isFinite(maxH) ? Math.min(needed, Math.ceil(maxH)) : needed;
    el.style.height = `${Math.max(minH, clamped)}px`;
  }, []);

  useLayoutEffect(() => {
    syncHeight();
  }, [value, syncHeight]);

  useEffect(() => {
    const el = localRef.current;
    if (!el) return;
    let lastWidth = el.clientWidth;
    const observer = new ResizeObserver(() => {
      const nextWidth = el.clientWidth;
      if (nextWidth !== lastWidth) {
        lastWidth = nextWidth;
        syncHeight();
      }
    });
    observer.observe(el);
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    let alive = true;
    const onFontChange = () => {
      if (alive) syncHeight();
    };
    void fonts?.ready.then(onFontChange);
    fonts?.addEventListener?.("loadingdone", onFontChange);
    return () => {
      alive = false;
      observer.disconnect();
      fonts?.removeEventListener?.("loadingdone", onFontChange);
    };
  }, [syncHeight]);

  return <textarea ref={setRefs} rows={1} value={value} {...rest} />;
});

// ── Saved Looks Shelf ("ชุดที่บันทึกไว้") ───────────────────────────────────

export function SavedLooksSection<Look extends { id: string; name: string }>({
  kindLabel,
  saved,
  say,
}: {
  kindLabel: string;
  saved: SavedLooks<Look>;
  say: (words: string) => void;
}) {
  const inputId = useId();
  const [name, setName] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!confirmId) return;
    const frame = requestAnimationFrame(() => {
      confirmBtnRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [confirmId]);

  async function handleSave() {
    if (saved.busy) return;
    if (!saved.save.available) {
      say(saved.save.reason);
      return;
    }
    const trimmed = name.trim();
    if (!trimmed) {
      say("ใส่ชื่อชุดก่อนบันทึก");
      return;
    }
    const ok = await saved.save.run(trimmed);
    if (ok) setName("");
  }

  return (
    <section className="te-lk-sec" aria-label={`ชุดที่บันทึกไว้ ${kindLabel}`}>
      <h3>ชุดที่บันทึกไว้</h3>
      <div className="te-lk-row">
        <input
          ref={nameInputRef}
          id={inputId}
          type="text"
          className="te-lk-input"
          value={name}
          maxLength={40}
          placeholder={`ตั้งชื่อชุด${kindLabel}`}
          aria-label={`ชื่อชุด${kindLabel}ที่จะบันทึก`}
          data-te-control={`saved-name-${kindLabel}`}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              if (!saved.busy) void handleSave();
            }
          }}
        />
        <button
          type="button"
          className="te-lk-btn"
          aria-disabled={!saved.save.available || saved.busy || undefined}
          data-te-control={`saved-save-${kindLabel}`}
          onClick={() => void handleSave()}
        >
          {saved.busy ? "กำลังบันทึก…" : "บันทึกชุดนี้"}
        </button>
      </div>
      {!saved.save.available && <p className="te-lk-quiet">{saved.save.reason}</p>}

      {saved.loading ? (
        <p className="te-lk-quiet">กำลังโหลดชุดที่บันทึกไว้…</p>
      ) : saved.list.length === 0 ? (
        <p className="te-lk-quiet">ยังไม่มีชุดที่บันทึกไว้</p>
      ) : (
        <ul className="te-lk-saved-list">
          {saved.list.map((look) => (
            <li key={look.id} className="te-lk-saved-item">
              <button
                type="button"
                className="te-lk-saved-use"
                aria-disabled={saved.busy || undefined}
                data-te-control={`saved-use-${look.id}`}
                title={look.name}
                onClick={() => {
                  if (!saved.busy) saved.use(look);
                }}
              >
                <span className="te-lk-saved-name" data-te-dots="">
                  {look.name}
                </span>
              </button>
              {confirmId === look.id ? (
                <div className="te-lk-row">
                  <button
                    ref={confirmBtnRef}
                    type="button"
                    className="te-lk-btn te-lk-btn-danger"
                    data-te-control={`saved-confirm-delete-${look.id}`}
                    onClick={() => {
                      setConfirmId(null);
                      void saved.remove(look);
                      nameInputRef.current?.focus();
                    }}
                  >
                    ยืนยันลบ
                  </button>
                  <button
                    type="button"
                    className="te-lk-btn"
                    onClick={() => setConfirmId(null)}
                  >
                    ยกเลิก
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="te-lk-btn"
                  aria-label={`ลบชุด ${look.name}`}
                  aria-disabled={saved.busy || undefined}
                  data-te-control={`saved-delete-${look.id}`}
                  onClick={() => {
                    if (!saved.busy) setConfirmId(look.id);
                  }}
                >
                  <KitIcon name="x" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
