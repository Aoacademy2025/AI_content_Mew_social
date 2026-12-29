"use client";

/**
 * Viewport, virtual keyboard (`visualViewport`), safe-area and layout geometry for the phone editor.
 *
 * Computes the 9:16 clip frame height and row tracks across portrait phone/tablet sizes
 * (360x640, 390x664, 390x844, 768x1024) and landscape phones (844x390, 667x375), keeps both the
 * clip and the open input field visible without overlap when `visualViewport` shrinks (ignoring
 * browser pinch-zoom via `visualViewport.scale`), and blocks accidental page zoom.
 */
import { useEffect, useMemo, useState, type CSSProperties, type RefObject } from "react";

export type PhoneMode = "home" | "rows" | "tool" | "list" | "export" | "write" | "full";
export type PhoneWriteKind = "caption" | "headline" | "name";

export type PhoneViewportState = {
  width: number;
  height: number;
  keyboardOpen: boolean;
  viewportTop: number;
  landscape: boolean;
  compact: boolean;
  tightCompact: boolean;
  /** An open tool is short: the clip has taken the height it left free. */
  roomyTool: boolean;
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
  // Pinched larger by hand: scale > 1.01 is browser zoom, not a virtual keyboard.
  if (!vv || vv.scale > 1.01) {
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
  writeBarHeight,
  noticeHeight = 0,
  cmdHeight = 0,
  toolHeight = 0,
  hasPresenterRow,
  showToolStrip,
}: {
  rootRef: RefObject<HTMLDivElement | null>;
  mode: PhoneMode;
  writeKind: PhoneWriteKind | null;
  writeBarHeight?: number | null;
  noticeHeight?: number;
  cmdHeight?: number;
  /** How high the open tool's content is, for a tool that may be short. 0: it keeps the usual share. */
  toolHeight?: number;
  hasPresenterRow: boolean;
  showToolStrip: boolean;
}): PhoneViewportState {
  const [box, setBox] = useState(() => ({
    width: typeof window === "undefined" ? 390 : Math.min(window.innerWidth, 700),
    height: typeof window === "undefined" ? 844 : window.innerHeight,
    winWidth: typeof window === "undefined" ? 390 : window.innerWidth,
    winHeight: typeof window === "undefined" ? 844 : window.innerHeight,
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
        winWidth: window.innerWidth,
        winHeight: window.innerHeight,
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
    const sync = () => {
      setVvState(readVisualViewport());
      setBox((prev) =>
        prev.winWidth === window.innerWidth && prev.winHeight === window.innerHeight
          ? prev
          : { ...prev, winWidth: window.innerWidth, winHeight: window.innerHeight },
      );
    };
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
    const baseHeight = box.height || box.winHeight;
    const outerHeight = vvState.keyboardOpen ? vvState.height : baseHeight;
    const rawInnerHeight = Math.max(120, outerHeight - box.safeTop - box.safeBottom);
    const effectiveNoticeH = mode === "full" ? 0 : Math.max(0, noticeHeight);
    const innerHeight = Math.max(120, rawInnerHeight - effectiveNoticeH);

    // Compare layout viewport dimensions (innerWidth vs innerHeight), never the keyboard-reduced height.
    const landscape = box.winWidth > box.winHeight && box.winHeight <= 500;
    const compact = (mode === "home" || mode === "export") && (rawInnerHeight < 815 || landscape);
    const low = innerHeight < 760 || compact;
    const narrow = width < 375;

    const toolKeyboard = mode === "tool" && vvState.keyboardOpen;
    const topH = (mode === "write" && (low || vvState.keyboardOpen || landscape)) || toolKeyboard ? 0 : low ? 48 : 52;
    const playH = 56;
    const cmdH = mode === "home" && cmdHeight > 48 ? Math.min(120, cmdHeight) : 48;
    const goH = 58;
    const r0 = 34;
    const laneH = 44;
    const hdH = low ? 46 : 48;
    const r4 = low ? 36 : 44;
    let tabsH = toolKeyboard ? 0 : low ? 52 : 54;
    let rc = mode === "rows" && low ? 36 : 45;
    let rp = 2 * rc;
    const pg = (mode === "home" && !compact) || mode === "rows" ? 8 : 9;

    const extraRows = hasPresenterRow ? 4 : 3;
    const tlHome = r0 + rp + rc + 6 + laneH;
    const tlRows = r0 + rp + rc + extraRows * r4 + 3 * (extraRows + 2) + 3;

    // Maximum clip frame height so the side column keeps enough horizontal space.
    const sideReserve = compact
      ? (width < 345 ? 174 : 186)
      : 22 + (mode === "rows" ? 162 : narrow ? 142 : 150);
    const maxClipByWidth = ((width - sideReserve) - 14) / 0.5625 + 14;
    const writeBarH = writeBarHeight && writeBarHeight > 0 ? writeBarHeight : writeKind === "headline" ? 124 : 68;

    let fh: number;
    let roomyTool = false;
    if (mode === "full") {
      fh = Math.min(rawInnerHeight - 122, (width - 34) / 0.5625 + 14);
    } else if (mode === "write") {
      // Never let the clip frame intrude into the writing bar, even when wrapped headline grows tall.
      fh = innerHeight - topH - writeBarH - (low || landscape ? 14 : 18);
    } else if (mode === "export") {
      fh = landscape ? Math.min(220, innerHeight * 0.5) : innerHeight - topH - (low ? 312 : 330);
    } else if (mode === "rows") {
      fh = landscape ? Math.min(230, innerHeight * 0.55) : innerHeight - topH - pg - hdH - tlRows;
    } else if (mode === "home") {
      if (landscape) {
        fh = clamp(innerHeight - topH - 24, 210, 260);
      } else if (compact) {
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
    } else if (toolKeyboard) {
      // Tool open while virtual keyboard is up: leave generous scrollable height for the panel body.
      const room = Math.max(56, innerHeight - 170);
      fh = clamp(innerHeight * 0.3, Math.min(90, room), Math.min(140, room));
    } else {
      fh = landscape ? clamp(innerHeight * 0.42, 120, 210) : innerHeight * 0.31 + 15;
      if (toolHeight > 0 && !landscape) {
        // What a short tool leaves free goes to the clip, as far as play and time still fit beside it.
        const room = innerHeight - topH - pg - 6 - tabsH - toolHeight - 2;
        const widest = (width - 22 - 168 - 14) / 0.5625 + 14;
        const grown = Math.min(room, widest);
        if (grown >= fh + 24) {
          fh = grown;
          roomyTool = true;
        }
      }
    }

    if (mode === "rows" && !landscape && fh > maxClipByWidth) {
      const give = Math.min(54, fh - maxClipByWidth);
      rp += give;
      fh -= give;
    }
    const veryLow = mode === "rows" && !landscape && fh < 232;
    if (mode === "rows" && !landscape && fh < 190) {
      const take = Math.min(26, 190 - fh);
      rp = Math.max(48, rp - take);
      fh += take;
    }

    let boundedFh: number;
    if (mode === "full") {
      boundedFh = Math.max(120, Math.floor(fh));
    } else if (mode === "write") {
      const maxForWrite = Math.max(48, innerHeight - topH - writeBarH - 14);
      const minForWrite = Math.min(104, maxForWrite);
      boundedFh = Math.floor(clamp(fh, minForWrite, Math.max(minForWrite, Math.min(maxClipByWidth, maxForWrite))));
    } else if (toolKeyboard) {
      const maxForToolKbd = Math.max(56, innerHeight - 170);
      boundedFh = Math.floor(clamp(fh, Math.min(72, maxForToolKbd), Math.min(maxClipByWidth, maxForToolKbd)));
    } else if (vvState.keyboardOpen) {
      const maxForKbd = Math.max(48, innerHeight - topH - 120);
      const minForKbd = Math.min(104, maxForKbd);
      boundedFh = Math.floor(clamp(fh, minForKbd, Math.max(minForKbd, Math.min(maxClipByWidth, maxForKbd))));
    } else if (mode === "home" && compact && !landscape) {
      // Keep the compact side column tall enough for the 4-row tight stack (184px) while leaving room for the timeline.
      const minCompact = Math.min(188, Math.max(132, innerHeight - topH - pg - cmdH - tabsH - r0 - laneH - 96));
      boundedFh = Math.floor(clamp(fh, minCompact, Math.max(minCompact, maxClipByWidth)));
    } else {
      const minFh = landscape ? 120 : 140;
      boundedFh = Math.floor(clamp(fh, minFh, Math.max(minFh, maxClipByWidth)));
    }

    const tightCompact = compact && !landscape && boundedFh < 238;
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
      landscape,
      compact,
      tightCompact,
      roomyTool,
      low,
      narrow,
      veryLow,
      clipFrameHeight: boundedFh,
      style: style as CSSProperties,
    };
  }, [box, vvState, mode, writeKind, writeBarHeight, noticeHeight, cmdHeight, toolHeight, hasPresenterRow, showToolStrip]);
}

/**
 * Prevents accidental browser pinch-zoom (two-finger touch, Safari gesture events, ctrl+wheel)
 * without owning timeline zoom itself — task 2's `Timeline` owns timeline pinch zoom.
 */
export function usePhoneTouchGuard(rootRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const blockMultiTouch = (event: TouchEvent) => {
      if (event.touches.length >= 2 && event.cancelable) event.preventDefault();
    };
    const onGesture = (event: Event) => {
      event.preventDefault();
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) event.preventDefault();
    };

    root.addEventListener("touchstart", blockMultiTouch, { passive: false });
    root.addEventListener("touchmove", blockMultiTouch, { passive: false });
    root.addEventListener("gesturestart", onGesture);
    root.addEventListener("gesturechange", onGesture);
    root.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      root.removeEventListener("touchstart", blockMultiTouch);
      root.removeEventListener("touchmove", blockMultiTouch);
      root.removeEventListener("gesturestart", onGesture);
      root.removeEventListener("gesturechange", onGesture);
      root.removeEventListener("wheel", onWheel);
    };
  }, [rootRef]);
}
