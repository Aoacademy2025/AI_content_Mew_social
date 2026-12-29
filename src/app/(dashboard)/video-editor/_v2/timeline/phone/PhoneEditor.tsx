"use client";

/**
 * Phone editor shell (`< 1024 px`, centered up to 700 px on tablets).
 *
 * Owns the mobile layout, modes (`home`, `rows`, `tool`, `list`, `export`, `write`, `full`),
 * accidental page-zoom guard (timeline pinch zoom belongs to task 2's `Timeline`), safe-area
 * padding, `visualViewport` virtual-keyboard handling, focus restoration, and Escape dismissal.
 *
 * Receives `Timeline`, the six `panels`, `ExportBox`, `ClipStage`, `MoreMenu`, and `Notices`
 * through `parts` (per `PhoneEditorProps` in `../types.ts`) — never builds copies of them.
 * No command preview on phone. In an open tool, "ส่งออกคลิป" is hidden so "เสร็จ" is the sole primary action.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { GoButton } from "@/components/create/kit";
import { axis, limit } from "@/lib/timeline-geometry";
import type { PhoneEditorProps, TimelineRowId, TimelineTab } from "../types";
import { PhoneCaptionList } from "./PhoneCaptionList";
import { PhoneCommandRow } from "./PhoneCommandRow";
import { exportButtonLabel, PhoneSideColumn } from "./PhoneSideColumn";
import { PhoneTopBar } from "./PhoneTopBar";
import { PhoneTransportBar } from "./PhoneTransportBar";
import { PhoneWriteBar } from "./PhoneWriteBar";
import { PhoneIcon, type PhoneIconName } from "./phone-icons";
import { usePhoneTouchGuard, usePhoneViewport, type PhoneMode, type PhoneWriteKind } from "./use-phone-viewport";
import "./phone.css";

const HOME_ROWS: readonly TimelineRowId[] = ["pictures", "captions"];
/** Tools whose content can be shorter than their share of the screen. The others fill it, or are still loading when they look short. */
const SHORT_TOOLS: ReadonlySet<TimelineTab> = new Set<TimelineTab>(["logo", "headline", "subtitle"]);
const ALL_ROWS: readonly TimelineRowId[] = ["pictures", "captions", "headline", "presenter", "voice", "music"];

const TOOL_TABS: readonly { id: TimelineTab; label: string; icon: PhoneIconName }[] = [
  { id: "style", label: "สไตล์", icon: "pal" },
  { id: "picture", label: "ภาพ", icon: "clips" },
  { id: "subtitle", label: "ซับ", icon: "sub" },
  { id: "headline", label: "พาดหัว", icon: "head" },
  { id: "logo", label: "โลโก้", icon: "logo" },
  { id: "music", label: "เพลง", icon: "music" },
];

const TAB_TITLE: Record<TimelineTab, string> = {
  style: "สไตล์",
  picture: "ภาพ",
  subtitle: "ซับ",
  headline: "พาดหัว",
  logo: "โลโก้",
  music: "เพลง",
};

/** Start phones zoomed to ~82 px/s (as in the approved design) so caption words are readable immediately. */
const PHONE_START_PX_PER_MS = 0.082;

function initialPhoneZoom(width: number, durationMs: number): number {
  const a0 = axis(Math.max(320, width), Math.max(1, durationMs), 0, true);
  if (a0.ratio <= 1 || a0.scale >= PHONE_START_PX_PER_MS) return 0;
  return limit(Math.log(PHONE_START_PX_PER_MS / a0.scale) / Math.log(a0.ratio), 0, 1);
}

type WriteState =
  | { kind: "caption"; cardId: string }
  | { kind: "headline"; line: 1 | 2 }
  | { kind: "name" };

type OverlayLayer = "full" | "write" | "export" | "list" | "tool" | "rows";
type FocusReturn = { node: HTMLElement | null; fallback: string };

export function PhoneEditor({ model, session, parts }: PhoneEditorProps) {
  const { MoreMenu, Notices, ClipStage, Timeline, panels, ExportBox } = parts;
  const ActivePanel = panels[model.panel.tab];

  const rootRef = useRef<HTMLDivElement>(null);
  const didInitZoomRef = useRef(false);
  const noticesSlotRef = useRef<HTMLDivElement>(null);
  const cmdRowRef = useRef<HTMLDivElement>(null);
  const panelBodyRef = useRef<HTMLDivElement>(null);
  const savedPanelScrollRef = useRef(0);
  const tabButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const openersRef = useRef<Partial<Record<OverlayLayer, FocusReturn>>>({});

  const [allRowsOpen, setAllRowsOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [writeState, setWriteState] = useState<WriteState | null>(null);
  const [writeBarHeight, setWriteBarHeight] = useState<number | null>(null);
  const [noticeHeight, setNoticeHeight] = useState(0);
  const [cmdHeight, setCmdHeight] = useState(0);
  const [toolHeight, setToolHeight] = useState(0);
  const [handledWishTurn, setHandledWishTurn] = useState<number | null>(null);
  const [wasExportOpen, setWasExportOpen] = useState(model.exporting.isOpen);
  const [wasPanelOpen, setWasPanelOpen] = useState(model.panel.isOpen);
  const [lostCaptionNotice, setLostCaptionNotice] = useState(0);

  const rememberOpener = useCallback((layer: OverlayLayer, fallback: string) => {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openersRef.current[layer] = { node: active, fallback };
  }, []);

  const restoreFocus = useCallback((layer: OverlayLayer, defaultFallback?: string) => {
    const saved = openersRef.current[layer];
    delete openersRef.current[layer];
    const fallback = saved?.fallback ?? defaultFallback;
    requestAnimationFrame(() => {
      if (saved?.node && saved.node.isConnected && saved.node.checkVisibility?.({ visibilityProperty: true })) {
        saved.node.focus({ preventScroll: true });
        return;
      }
      if (!fallback || !rootRef.current) return;
      const target = rootRef.current.querySelector<HTMLElement>(fallback);
      target?.focus({ preventScroll: true });
    });
  }, []);

  // Look up the writing caption by stable card id on every render.
  const writingCaptionCard =
    writeState?.kind === "caption"
      ? model.rows.captions.cards.find((card) => card.id === writeState.cardId) ?? null
      : null;

  // If the caption being edited disappears (agent change, undo, delete), close the bar and notify.
  if (writeState?.kind === "caption" && !writingCaptionCard) {
    setWriteState(null);
    setLostCaptionNotice((n) => n + 1);
  }

  // Sync local overlay flags during render when external model state opens export, panel, or headline wish.
  const headlineWish =
    model.panel.wish && model.panel.wish.tab === "headline" && model.panel.wish.part === "words"
      ? model.panel.wish
      : null;

  if (headlineWish && headlineWish.turn !== handledWishTurn) {
    setHandledWishTurn(headlineWish.turn);
    setWriteState({ kind: "headline", line: 1 });
  }
  if (model.exporting.isOpen !== wasExportOpen) {
    setWasExportOpen(model.exporting.isOpen);
    if (model.exporting.isOpen) {
      setFullScreen(false);
      setWriteState(null);
      setListOpen(false);
    }
  }
  if (model.panel.isOpen !== wasPanelOpen) {
    setWasPanelOpen(model.panel.isOpen);
    if (model.panel.isOpen) {
      setAllRowsOpen(false);
      setListOpen(false);
    }
  }

  // Acknowledge headline word-edit wish and pause playback after render.
  useEffect(() => {
    if (headlineWish) {
      model.transport.pause();
      model.panel.done();
    }
  }, [headlineWish, model.panel, model.transport]);

  const sayRef = useRef(model.say);
  const announcedLostRef = useRef(0);
  useEffect(() => {
    sayRef.current = model.say;
  }, [model.say]);

  // Announce once when the caption being edited was removed underneath the write bar.
  useEffect(() => {
    if (lostCaptionNotice > announcedLostRef.current) {
      announcedLostRef.current = lostCaptionNotice;
      sayRef.current("ซับที่กำลังแก้ไม่อยู่แล้ว");
      restoreFocus("write", '[data-phone-opener="write-caption"], .te-ph-all-btn');
    }
  }, [lostCaptionNotice, restoreFocus]);

  const activeWriteState = writeState?.kind === "caption" && !writingCaptionCard ? null : writeState;

  const mode: PhoneMode = fullScreen
    ? "full"
    : activeWriteState
      ? "write"
      : model.exporting.isOpen
        ? "export"
        : listOpen
          ? "list"
          : model.panel.isOpen
            ? "tool"
            : allRowsOpen
              ? "rows"
              : "home";

  const writeKind: PhoneWriteKind | null = activeWriteState?.kind ?? null;

  const showToolStrip =
    mode === "tool" &&
    (model.panel.tab === "style" ||
      model.panel.tab === "music" ||
      model.panel.tab === "logo" ||
      (model.panel.tab === "headline" && !model.headline.value.enabled));

  const vp = usePhoneViewport({
    rootRef,
    mode,
    writeKind,
    writeBarHeight: mode === "write" ? writeBarHeight : null,
    noticeHeight: mode === "full" ? 0 : noticeHeight,
    cmdHeight: mode === "home" ? cmdHeight : 0,
    toolHeight: mode === "tool" && SHORT_TOOLS.has(model.panel.tab) ? toolHeight : 0,
    hasPresenterRow: model.rows.presenter !== null,
    showToolStrip,
  });

  usePhoneTouchGuard(rootRef);

  // Set readable initial zoom (~82 px/s) once on mount when zoom starts at 0; never overwrite a user-chosen zoom.
  useLayoutEffect(() => {
    if (didInitZoomRef.current) return;
    didInitZoomRef.current = true;
    if (model.view.zoom > 0.001) return;
    const z = initialPhoneZoom(vp.width, model.transport.durationMs);
    if (z > 0.001) model.view.setZoom(Number(z.toFixed(4)));
  }, [model.view, model.transport.durationMs, vp.width]);

  // Measure the notice strip and home command row so neither can push the main export button off screen.
  useEffect(() => {
    const slot = noticesSlotRef.current;
    if (!slot) return;
    const sync = () => {
      const next = Math.ceil(slot.getBoundingClientRect().height);
      setNoticeHeight((prev) => (prev === next ? prev : next));
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(slot);
    return () => ro.disconnect();
  }, [mode, model.notices]);

  useEffect(() => {
    const row = cmdRowRef.current;
    if (!row) return;
    const sync = () => {
      const next = Math.ceil(row.getBoundingClientRect().height);
      setCmdHeight((prev) => (prev === next ? prev : next));
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(row);
    return () => ro.disconnect();
  }, [mode, model.chosen, vp.width]);

  // How high the open tool's own content is, so that a short one gives its free height to the clip.
  useLayoutEffect(() => {
    const body = panelBodyRef.current;
    const content = body?.firstElementChild;
    if (mode !== "tool" || !body || !content) return;
    const sync = () => {
      const pad = getComputedStyle(body);
      const next = Math.ceil(content.getBoundingClientRect().height + (parseFloat(pad.paddingTop) || 0) + (parseFloat(pad.paddingBottom) || 0));
      setToolHeight((prev) => (prev === next ? prev : next));
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(content);
    return () => ro.disconnect();
  }, [mode, model.panel.tab]);

  // When a virtual keyboard opens or a field inside a tool panel receives focus, scroll it into view above the keyboard.
  useEffect(() => {
    if (!vp.keyboardOpen) return;
    const scrollFocused = () => {
      const active = document.activeElement;
      const body = panelBodyRef.current;
      if (!(active instanceof HTMLElement)) return;
      if (body && body.contains(active)) {
        const bodyRect = body.getBoundingClientRect();
        const targetRect = active.getBoundingClientRect();
        const delta = targetRect.bottom - bodyRect.bottom + 12;
        if (delta > 0) body.scrollTop += delta;
        else if (targetRect.top < bodyRect.top + 8) body.scrollTop -= bodyRect.top + 8 - targetRect.top;
      } else if (rootRef.current?.contains(active)) {
        active.scrollIntoView({ block: "nearest", behavior: "instant" });
      }
    };
    const id = requestAnimationFrame(() => requestAnimationFrame(scrollFocused));
    const body = panelBodyRef.current;
    body?.addEventListener("focusin", scrollFocused);
    return () => {
      cancelAnimationFrame(id);
      body?.removeEventListener("focusin", scrollFocused);
    };
  }, [vp.keyboardOpen, vp.height, mode]);

  const openFullScreen = useCallback(() => {
    rememberOpener("full", ".te-ph-fs-btn, .te-ph-fs-icon");
    savedPanelScrollRef.current = panelBodyRef.current?.scrollTop ?? 0;
    setFullScreen(true);
  }, [rememberOpener]);

  const closeFullScreen = useCallback(() => {
    setFullScreen(false);
    restoreFocus("full", ".te-ph-fs-btn, .te-ph-fs-icon");
    requestAnimationFrame(() => {
      if (panelBodyRef.current) panelBodyRef.current.scrollTop = savedPanelScrollRef.current;
    });
  }, [restoreFocus]);

  const openCaptionWrite = useCallback(
    (cardId: string) => {
      model.transport.pause();
      const card = model.rows.captions.cards.find((c) => c.id === cardId);
      if (!card) return;
      rememberOpener("write", `[data-phone-edit-card="${card.id}"], [data-phone-opener="write-caption"]`);
      model.select({ row: "captions", id: card.id });
      const now = model.transport.clock.now();
      if (now < card.startMs || now >= card.endMs) {
        model.transport.seek(card.startMs + Math.min(200, Math.floor((card.endMs - card.startMs) / 3)));
      }
      setWriteState({ kind: "caption", cardId: card.id });
    },
    [model, rememberOpener],
  );

  const openHeadlineWrite = useCallback(
    (line: 1 | 2) => {
      rememberOpener("write", `[data-phone-opener="write-headline-${line}"], [data-phone-command="headline-write"]`);
      model.transport.pause();
      const { startMs, endMs } = model.rows.headline.cards[0] ?? { startMs: 0, endMs: Math.min(model.headline.value.durationMs, model.transport.durationMs) };
      const now = model.transport.clock.now();
      if (now < startMs || now >= endMs) model.transport.seek(startMs + Math.min(300, Math.floor((endMs - startMs) / 2)));
      setWriteState({ kind: "headline", line });
    },
    [model, rememberOpener],
  );

  const openNameWrite = useCallback(() => {
    rememberOpener("write", ".te-ph-title-btn");
    model.transport.pause();
    setWriteState({ kind: "name" });
  }, [model.transport, rememberOpener]);

  const closeWrite = useCallback(() => {
    setWriteState(null);
    setWriteBarHeight(null);
    restoreFocus("write", ".te-ph-title-btn");
  }, [restoreFocus]);

  const openList = useCallback(() => {
    rememberOpener("list", ".te-ph-all-btn");
    if (model.panel.isOpen) model.panel.close();
    if (model.exporting.isOpen) model.exporting.close();
    setAllRowsOpen(false);
    setListOpen(true);
  }, [model.exporting, model.panel, rememberOpener]);

  const closeList = useCallback(() => {
    setListOpen(false);
    restoreFocus("list", ".te-ph-all-btn");
  }, [restoreFocus]);

  const openRows = useCallback(() => {
    rememberOpener("rows", ".te-ph-rows-btn");
    setAllRowsOpen(true);
  }, [rememberOpener]);

  const closeRows = useCallback(() => {
    setAllRowsOpen(false);
    restoreFocus("rows", ".te-ph-rows-btn");
  }, [restoreFocus]);

  const openToolTab = useCallback(
    (tabId: TimelineTab) => {
      if (!model.panel.isOpen) {
        rememberOpener("tool", `[data-phone-tab="${tabId}"]`);
      } else {
        openersRef.current.tool = {
          node: tabButtonRefs.current[TOOL_TABS.findIndex((t) => t.id === tabId)] ?? null,
          fallback: `[data-phone-tab="${tabId}"]`,
        };
      }
      setFullScreen(false);
      setWriteState(null);
      setListOpen(false);
      setAllRowsOpen(false);
      if (model.exporting.isOpen) model.exporting.close();
      if (tabId === "picture" && model.selection?.row !== "pictures") {
        const pics = model.rows.pictures.cards;
        if (pics.length > 0) {
          const now = model.transport.clock.now();
          const current = pics.find((p) => now >= p.startMs && now < p.endMs) ?? pics[0];
          model.select({ row: "pictures", id: current.id });
        }
      }
      model.panel.open(tabId);
    },
    [model, rememberOpener],
  );

  const closeActiveTool = useCallback(() => {
    const currentTab = model.panel.tab;
    model.panel.close();
    restoreFocus("tool", `[data-phone-tab="${currentTab}"]`);
  }, [model.panel, restoreFocus]);

  const openExport = useCallback(() => {
    rememberOpener("export", ".te-ph-go");
    model.exporting.open();
  }, [model.exporting, rememberOpener]);

  const closeExport = useCallback(() => {
    model.exporting.close();
    restoreFocus("export", ".te-ph-go");
  }, [model.exporting, restoreFocus]);

  // Escape closes the presenter overlay or topmost open mode and returns focus to its opener.
  useEffect(() => {
    const presenterOpen = Boolean(model.presenter?.open);
    if (mode === "home" && !presenterOpen) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("dialog, [role='dialog'], [role='alertdialog'], [role='menu']")) return;
      if (document.querySelector("dialog[open]")) return;
      if (presenterOpen && model.presenter) {
        event.preventDefault();
        model.presenter.close();
        return;
      }
      if (mode === "home") return;
      event.preventDefault();
      if (mode === "full") closeFullScreen();
      else if (mode === "write") closeWrite();
      else if (mode === "export") closeExport();
      else if (mode === "list") closeList();
      else if (mode === "tool") closeActiveTool();
      else if (mode === "rows") closeRows();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, model.presenter, closeFullScreen, closeWrite, closeExport, closeList, closeActiveTool, closeRows]);

  const stepZoom = useCallback(
    (delta: number) => {
      const next = Math.max(0, Math.min(1, Number((model.view.zoom + delta).toFixed(2))));
      model.view.setZoom(next);
    },
    [model.view],
  );

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const last = TOOL_TABS.length - 1;
    const nextIdx =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? last
          : event.key === "ArrowRight"
            ? (idx + 1) % TOOL_TABS.length
            : (idx - 1 + TOOL_TABS.length) % TOOL_TABS.length;
    const nextTab = TOOL_TABS[nextIdx];
    tabButtonRefs.current[nextIdx]?.focus();
    if (mode === "tool") openToolTab(nextTab.id);
  };

  const selectedCaptionId =
    model.selection?.row === "captions"
      ? model.selection.id
      : model.rows.captions.cards[0]?.id ?? null;

  const toolKeyboard = mode === "tool" && vp.keyboardOpen;
  const showTopBar = mode !== "full" && !toolKeyboard && !(mode === "write" && (vp.low || vp.keyboardOpen || vp.landscape));
  const showCommandBar = mode === "home";
  const showBottomTransport = mode === "home" && !vp.compact;
  const showTimeline = mode === "home" || mode === "rows";
  const showToolRail = (mode === "home" || mode === "tool") && !toolKeyboard;
  const showBottomExport = mode === "home" && !vp.compact;

  const activeTabIdx = TOOL_TABS.findIndex((t) => t.id === model.panel.tab);
  const focusableTabIdx = mode === "tool" && activeTabIdx >= 0 ? activeTabIdx : 0;

  return (
    <div
      ref={rootRef}
      className={[
        "te-ph",
        vp.landscape ? "is-landscape" : "",
        vp.compact ? "is-compact" : "",
        vp.low ? "is-low" : "",
        vp.narrow ? "is-narrow" : "",
        vp.veryLow ? "is-vlow" : "",
        vp.keyboardOpen ? "is-kbd" : "",
      ].filter(Boolean).join(" ")}
      data-phone-mode={mode}
      data-phone-write={writeKind ?? undefined}
      style={vp.style}
    >
      {/* Top bar (or full-screen back bar) */}
      {mode === "full" ? (
        <header className="te-ph-full-top">
          <button
            type="button"
            className="te-ph-full-back"
            aria-label="กลับไปหน้าตัดต่อ"
            onClick={closeFullScreen}
          >
            <PhoneIcon name="back" />
            <span>กลับ</span>
          </button>
        </header>
      ) : (
        showTopBar && (
          <PhoneTopBar
            model={model}
            moreMenu={<MoreMenu model={model} phone />}
            onEditName={openNameWrite}
          />
        )
      )}

      {/* Notices strip / floating status from task 4 */}
      {mode !== "full" && (
        <div ref={noticesSlotRef} className="te-ph-notices-slot">
          <Notices model={model} phone />
        </div>
      )}

      {/* Stage: 9:16 clip frame + side column */}
      <div className="te-ph-stage">
        <section className="te-ph-pv" aria-label="คลิป">
          <div
            className="te-ph-frame"
            onClick={(event) => {
              const target = event.target instanceof Element ? event.target : null;
              if (target?.closest("button, input, textarea, [role=slider], .te-stage-sub-drag, .te-stage-head-drag")) return;
              if (model.presenter?.open) return;
              if (mode === "full") {
                model.transport.toggle();
              }
            }}
          >
            <ClipStage model={model} session={session} phone />
          </div>
        </section>

        {mode !== "full" && (
          <PhoneSideColumn
            model={model}
            mode={mode}
            writeKind={writeKind}
            vp={vp}
            showToolStrip={showToolStrip}
            onOpenList={openList}
            onOpenFull={openFullScreen}
            onEditCaption={openCaptionWrite}
            onEditHeadline={openHeadlineWrite}
          />
        )}
      </div>

      {/* Full-screen transport bar */}
      {mode === "full" && (
        <div className="te-ph-full-bar">
          <PhoneTransportBar model={model} showStrip showMute />
        </div>
      )}

      {/* Standard home transport row */}
      {showBottomTransport && (
        <div className="te-ph-play-row">
          <PhoneTransportBar model={model} showStrip showMute />
        </div>
      )}

      {/* Home command row */}
      {showCommandBar && (
        <div ref={cmdRowRef} className="te-ph-cmd-row">
          <PhoneCommandRow
            model={model}
            hideIcons={false}
            onWriteCaption={() => { if (selectedCaptionId) openCaptionWrite(selectedCaptionId); }}
            onWriteHeadline={() => openHeadlineWrite(1)}
          />
        </div>
      )}

      {/* All-rows header bar */}
      {mode === "rows" && (
        <div className="te-ph-rows-head">
          {vp.veryLow ? (
            <GoButton className="te-ph-go is-vlow" icon="down" onClick={openExport}>
              {exportButtonLabel(model)}
            </GoButton>
          ) : (
            <h2>ทุกแถว</h2>
          )}
          <div className="te-ph-rows-actions">
            <button
              type="button"
              className="te-ph-ib"
              aria-label="ย่อเส้นเวลา"
              aria-disabled={model.view.zoom <= 0.001}
              onClick={() => stepZoom(-0.2)}
            >
              <PhoneIcon name="zout" plate={model.view.zoom > 0.001} />
            </button>
            <button
              type="button"
              className="te-ph-ib"
              aria-label="ขยายเส้นเวลา"
              aria-disabled={model.view.zoom >= 0.999}
              onClick={() => stepZoom(0.2)}
            >
              <PhoneIcon name="zin" plate={model.view.zoom < 0.999} />
            </button>
            <button type="button" className="te-ph-done" onClick={closeRows}>
              เสร็จ
            </button>
          </div>
        </div>
      )}

      {/* Black timeline slot (task 2 plugged in here; task 2 owns timeline pinch zoom) */}
      {showTimeline && (
        <section className="te-ph-tl-slot" aria-label="เส้นเวลา">
          <div className="te-ph-tl-body">
            <Timeline model={model} phone rows={mode === "rows" ? ALL_ROWS : HOME_ROWS} />
          </div>
          {mode === "home" && (
            <div className="te-ph-tl-lane">
              <button type="button" className="te-ph-rows-btn" onClick={openRows}>
                <PhoneIcon name="rows" plate={false} />
                <span>ทุกแถว</span>
              </button>
              <div className="te-ph-tl-zoom">
                <button
                  type="button"
                  className="te-ph-ib is-dark"
                  aria-label="ย่อเส้นเวลา"
                  aria-disabled={model.view.zoom <= 0.001}
                  onClick={() => stepZoom(-0.2)}
                >
                  <PhoneIcon name="zout" plate={false} />
                </button>
                <button
                  type="button"
                  className="te-ph-ib is-dark"
                  aria-label="ขยายเส้นเวลา"
                  aria-disabled={model.view.zoom >= 0.999}
                  onClick={() => stepZoom(0.2)}
                >
                  <PhoneIcon name="zin" plate={false} />
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Open tool slot (tasks 5 & 6 plugged in here).
          Each panel's own head row (title or sub-tabs) sticks at the top beside "เสร็จ".
          "ส่งออกคลิป" is hidden so "เสร็จ" is the sole primary action. */}
      {mode === "tool" && (
        <section className="te-ph-panel is-tool-panel" aria-label={TAB_TITLE[model.panel.tab]}>
          <button type="button" className="te-ph-done te-ph-panel-done" onClick={closeActiveTool}>
            เสร็จ
          </button>
          <div ref={panelBodyRef} className="te-ph-panel-body" role="tabpanel" aria-label={TAB_TITLE[model.panel.tab]}>
            <ActivePanel key={model.panel.tab} model={model} phone />
          </div>
        </section>
      )}

      {/* Full caption list */}
      {mode === "list" && (
        <PhoneCaptionList
          model={model}
          onEditCaption={openCaptionWrite}
          onClose={closeList}
        />
      )}

      {/* Export box slot (task 7 plugged in here). Kept mounted and hidden when closed. */}
      <div className="te-ph-export-slot" hidden={mode !== "export"}>
        <ExportBox model={model} phone />
      </div>

      {/* Keyboard-docked writing bar */}
      {mode === "write" && activeWriteState && (
        <PhoneWriteBar
          key={activeWriteState.kind === "caption" ? `caption-${activeWriteState.cardId}` : activeWriteState.kind}
          model={model}
          kind={activeWriteState.kind}
          captionCard={writingCaptionCard}
          headlineFocusLine={activeWriteState.kind === "headline" ? activeWriteState.line : 1}
          onHeightChange={setWriteBarHeight}
          onDone={closeWrite}
        />
      )}

      {/* Bottom 6-tab tool rail */}
      {showToolRail && (
        <div className="te-ph-rail" role="tablist" aria-label="เครื่องมือ">
          {TOOL_TABS.map((item, idx) => {
            const selected = mode === "tool" && model.panel.tab === item.id;
            return (
              <button
                key={item.id}
                ref={(node) => { tabButtonRefs.current[idx] = node; }}
                type="button"
                role="tab"
                className="te-ph-tab"
                aria-selected={selected}
                tabIndex={idx === focusableTabIdx ? 0 : -1}
                data-phone-tab={item.id}
                onClick={() => openToolTab(item.id)}
                onKeyDown={(event) => onTabKeyDown(event, idx)}
              >
                <PhoneIcon name={item.icon} plate={!selected} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main export button (standard home only; compact home & rows render it in the side column/header) */}
      {showBottomExport && (
        <div className="te-ph-go-row">
          <GoButton className="te-ph-go" icon="down" onClick={openExport}>
            {exportButtonLabel(model)}
          </GoButton>
        </div>
      )}
    </div>
  );
}
