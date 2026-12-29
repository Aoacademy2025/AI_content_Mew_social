"use client";

/**
 * Viewport, virtual keyboard (`visualViewport`), safe-area and layout geometry for the phone editor.
 *
 * Computes the exact 9:16 clip frame height and row tracks for every mode (`home`, `rows`, `tool`,
 * `list`, `export`, `write`, `full`) across phone and tablet widths (360x640, 390x664, 390x844, 768x1024)
 * and keeps both the clip and the open input field visible when the on-screen keyboard shrinks `visualViewport`.
 */
import { useEffect, useMemo, useState, type CSSProperties, type RefObject } from "react";

export type PhoneMode = "home" | "rows" | "tool" | "list" | "export" | "write" | "full";
export type PhoneWriteKind = "caption" | "headline" | "name";

export type PhoneViewportState = {
  width: number;
  height: number;
  keyboardOpen: boolean;
  viewportTop: number;
  compact: boolean;
  low: boolean;
  narrow: boolean;
  veryLow: boolean;
  clipFrameHeight: number;
  style: CSSProperties;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function readVisualViewport(): { height: number; offsetTop: number; keyboardOpen: boolean } {
  if (typeof window === "undefined") {
    return { height: 844, offsetTop: 0, keyboardOpen: false };
  }
  const vv = window.visualViewport;
  const fullHeight = window.innerHeight || 844;
  if (!vv) {
    return { height: fullHeight, offsetTop: 0, keyboardOpen: false };
  }
  const shrunk = fullHeight - vv.height > 90;
  return {
    height: shrunk ? Math.round(vv.height) : fullHeight,
    offsetTop: shrunk ? Math.max(0, Math.round(vv.offsetTop)) : 0,
    keyboardOpen: shrunk,
  };
}

export function usePhoneViewport({
  rootRef,
  mode,
  writeKind,
  hasPresenterRow,
  showToolStrip,
}: {
  rootRef: RefObject<HTMLDivElement | null>;
  mode: PhoneMode;
  writeKind: PhoneWriteKind | null;
  hasPresenterRow: boolean;
  showToolStrip: boolean;
}): PhoneViewportState {
  const [box, setBox] = useState(() => ({
    width: typeof window === "undefined" ? 390 : Math.min(window.innerWidth, 700),
    height: typeof window === "undefined" ? 844 : window.innerHeight,
    safeTop: 0,
    safeBottom: 0,
  }));
  const [vvState, setVvState] = useState(readVisualViewport);

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const measure = () => {
      const style = getComputedStyle(node);
      const safeTop = parseFloat(style.paddingTop) || 0;
      const safeBottom = parseFloat(style.paddingBottom) || 0;
      setBox({
        width: node.clientWidth || Math.min(window.innerWidth, 700),
        height: node.clientHeight || window.innerHeight,
        safeTop,
        safeBottom,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [rootRef]);

  useEffect(() => {
    const sync = () => setVvState(readVisualViewport());
    sync();
    window.addEventListener("resize", sync);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", sync);
    vv?.addEventListener("scroll", sync);
    return () => {
      window.removeEventListener("resize", sync);
      vv?.removeEventListener("resize", sync);
      vv?.removeEventListener("scroll", sync);
    };
  }, []);

  return useMemo(() => {
    const width = Math.max(320, box.width);
    const outerHeight = vvState.keyboardOpen ? vvState.height : box.height;
    const innerHeight = Math.max(240, outerHeight - box.safeTop - box.safeBottom);

    const compact = (mode === "home" || mode === "export") && innerHeight < 815;
    const low = innerHeight < 760 || compact;
    const narrow = width < 375;

    const topH = mode === "write" && (low || vvState.keyboardOpen) ? 0 : low ? 48 : 52;
    const playH = 56;
    const cmdH = 48;
    const goH = 58;
    const r0 = 34;
    const laneH = 44;
    const hdH = low ? 46 : 48;
    const r4 = low ? 36 : 44;
    let tabsH = low ? 52 : 54;
    let rc = mode === "rows" && low ? 36 : 45;
    let rp = 2 * rc;
    const pg = (mode === "home" && !compact) || mode === "rows" ? 8 : 9;

    const extraRows = hasPresenterRow ? 4 : 3;
    const tlHome = r0 + rp + rc + 6 + laneH;
    const tlRows = r0 + rp + rc + extraRows * r4 + 3 * (extraRows + 2) + 3;

    // Maximum clip frame height so the side column keeps enough horizontal space.
    const sideReserve = compact
      ? (width < 345 ? 174 : 186)
      : 22 + (mode === "rows" ? 168 : narrow ? 148 : 158);
    const maxClipByWidth = ((width - sideReserve) - 14) / 0.5625 + 14;
    const writeBarH = writeKind === "headline" ? 124 : 68;

    let fh: number;
    if (mode === "full") {
      fh = Math.min(innerHeight - 122, (width - 34) / 0.5625 + 14);
    } else if (mode === "write") {
      fh = innerHeight - topH - writeBarH - (low ? 14 : 18);
    } else if (mode === "export") {
      fh = innerHeight - topH - (low ? 312 : 330);
    } else if (mode === "rows") {
      fh = innerHeight - topH - pg - hdH - tlRows;
    } else if (mode === "home") {
      if (compact) {
        const room = innerHeight - topH - pg - cmdH - tabsH - r0 - laneH - 12;
        let u = clamp((room - Math.ceil(innerHeight * 0.4) - 14) / 3, 28, 45);
        if (room - 3 * u > maxClipByWidth) {
          u = (room - maxClipByWidth) / 3;
          if (u > 70) {
            tabsH += Math.min(10, 3 * (u - 70));
            u = 70;
          }
        }
        rc = Math.floor(u);
        rp = 2 * rc;
        fh = room - 3 * rc;
      } else {
        fh = innerHeight - topH - pg - playH - cmdH - tlHome - tabsH - goH;
      }
    } else if (mode === "tool" && vvState.keyboardOpen) {
      // Tool open while real virtual keyboard is up: shrink clip so the open field & clip both remain visible.
      fh = clamp(innerHeight * 0.34, 110, Math.max(110, innerHeight - topH - tabsH - 130));
    } else {
      fh = innerHeight * 0.31 + 15;
    }

    if (mode === "rows" && fh > maxClipByWidth) {
      const give = Math.min(54, fh - maxClipByWidth);
      rp += give;
      fh -= give;
    }
    const veryLow = mode === "rows" && fh < 232;
    if (mode === "rows" && fh < 190) {
      const take = Math.min(26, 190 - fh);
      rp = Math.max(48, rp - take);
      fh += take;
    }

    // Never collapse the clip below a clear visible minimum even on a small visualViewport.
    const minFh = mode === "write" || vvState.keyboardOpen ? 104 : 140;
    const boundedFh = mode === "full"
      ? Math.max(160, Math.floor(fh))
      : Math.floor(clamp(fh, minFh, Math.max(minFh, maxClipByWidth)));

    const stepQ = Math.min(58, Math.max(44, (boundedFh - (mode === "home" ? 46 : 0)) / 4));

    const style: Record<string, string> = {
      "--ph-top": `${topH}px`,
      "--ph-play": `${playH}px`,
      "--ph-cmd": `${cmdH}px`,
      "--ph-tabs": `${tabsH}px`,
      "--ph-go": `${goH}px`,
      "--ph-hd": `${hdH}px`,
      "--ph-pg": `${pg}px`,
      "--ph-fh": `${boundedFh}px`,
      "--ph-q": `${Math.round(stepQ)}px`,
      "--ph-r0": `${r0}px`,
      "--ph-rp": `${rp}px`,
      "--ph-rc": `${rc}px`,
      "--ph-r4": `${r4}px`,
      "--ph-lane": `${laneH}px`,
      "--ph-vt": `${vvState.offsetTop}px`,
      "--ph-tool-strip": showToolStrip ? "1" : "0",
    };
    if (vvState.keyboardOpen) {
      style["--ph-vh"] = `${vvState.height}px`;
    }

    return {
      width,
      height: innerHeight,
      keyboardOpen: vvState.keyboardOpen,
      viewportTop: vvState.offsetTop,
      compact,
      low,
      narrow,
      veryLow,
      clipFrameHeight: boundedFh,
      style: style as CSSProperties,
    };
  }, [box, vvState, mode, writeKind, hasPresenterRow, showToolStrip]);
}

/**
 * Prevents accidental page zoom (two-finger pinch or Safari gesture events) outside the timeline,
 * and translates two-finger pinch inside the timeline slot into `model.view.setZoom`.
 */
export function usePhoneTouchGuard({
  rootRef,
  timelineSlotRef,
  zoom,
  onZoom,
}: {
  rootRef: RefObject<HTMLDivElement | null>;
  timelineSlotRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  onZoom: (next: number) => void;
}) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    let pinchStartDist = 0;
    let pinchStartZoom = 0;

    const distance = (touches: TouchList) =>
      Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length < 2) return;
      const slot = timelineSlotRef.current;
      const target = event.target instanceof Node ? event.target : null;
      if (slot && target && slot.contains(target)) {
        pinchStartDist = distance(event.touches);
        pinchStartZoom = zoom;
      }
      event.preventDefault();
    };

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length < 2) return;
      event.preventDefault();
      if (pinchStartDist > 0) {
        const ratio = distance(event.touches) / pinchStartDist;
        const next = clamp(pinchStartZoom + (ratio - 1) * 0.55, 0, 1);
        onZoom(next);
      }
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) pinchStartDist = 0;
    };

    const onGesture = (event: Event) => {
      event.preventDefault();
    };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) event.preventDefault();
    };

    root.addEventListener("touchstart", onTouchStart, { passive: false });
    root.addEventListener("touchmove", onTouchMove, { passive: false });
    root.addEventListener("touchend", onTouchEnd);
    root.addEventListener("touchcancel", onTouchEnd);
    root.addEventListener("gesturestart", onGesture);
    root.addEventListener("gesturechange", onGesture);
    root.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      root.removeEventListener("touchstart", onTouchStart);
      root.removeEventListener("touchmove", onTouchMove);
      root.removeEventListener("touchend", onTouchEnd);
      root.removeEventListener("touchcancel", onTouchEnd);
      root.removeEventListener("gesturestart", onGesture);
      root.removeEventListener("gesturechange", onGesture);
      root.removeEventListener("wheel", onWheel);
    };
  }, [rootRef, timelineSlotRef, zoom, onZoom]);
}
