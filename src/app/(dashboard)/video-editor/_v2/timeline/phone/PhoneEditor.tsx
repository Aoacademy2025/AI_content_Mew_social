"use client";

/**
 * Phone editor shell (`< 1024 px`, centered up to 700 px on tablets).
 *
 * Owns the mobile layout, modes (`home`, `rows`, `tool`, `list`, `export`, `write`, `full`),
 * touch gestures (pinch zoom on the timeline, no accidental page scroll/zoom), safe-area padding,
 * and `visualViewport` virtual-keyboard handling.
 *
 * Receives `Timeline`, the six `panels`, `ExportBox`, `ClipStage`, `MoreMenu`, and `Notices`
 * through `parts` (per `PhoneEditorProps` in `../types.ts`) — never builds copies of them.
 * No command preview on phone. In an open tool, "ส่งออกคลิป" is hidden so "เสร็จ" is the sole primary action.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { GoButton } from "@/components/create/kit";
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

type WriteState =
  | { kind: "caption"; index: number }
  | { kind: "headline"; line: 1 | 2 }
  | { kind: "name" };

export function PhoneEditor({ model, session, parts }: PhoneEditorProps) {
  const { MoreMenu, Notices, ClipStage, Timeline, panels, ExportBox } = parts;
  const ActivePanel = panels[model.panel.tab];

  const rootRef = useRef<HTMLDivElement>(null);
  const timelineSlotRef = useRef<HTMLDivElement>(null);
  const panelBodyRef = useRef<HTMLDivElement>(null);
  const savedPanelScrollRef = useRef(0);
  const tabButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const [allRowsOpen, setAllRowsOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [writeState, setWriteState] = useState<WriteState | null>(null);
  const [handledWishTurn, setHandledWishTurn] = useState<number | null>(null);
  const [wasExportOpen, setWasExportOpen] = useState(model.exporting.isOpen);
  const [wasPanelOpen, setWasPanelOpen] = useState(model.panel.isOpen);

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

  const mode: PhoneMode = fullScreen
    ? "full"
    : writeState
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

  const writeKind: PhoneWriteKind | null = writeState?.kind ?? null;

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
    hasPresenterRow: model.rows.presenter !== null,
    showToolStrip,
  });

  usePhoneTouchGuard({
    rootRef,
    timelineSlotRef,
    zoom: model.view.zoom,
    onZoom: model.view.setZoom,
  });

  // When a real virtual keyboard opens for an input inside a tool panel, keep that input in view.
  useEffect(() => {
    if (!vp.keyboardOpen) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && rootRef.current?.contains(active)) {
      const id = requestAnimationFrame(() => {
        active.scrollIntoView({ block: "nearest", behavior: "instant" });
      });
      return () => cancelAnimationFrame(id);
    }
  }, [vp.keyboardOpen, vp.height]);

  const openFullScreen = useCallback(() => {
    savedPanelScrollRef.current = panelBodyRef.current?.scrollTop ?? 0;
    setFullScreen(true);
  }, []);

  const closeFullScreen = useCallback(() => {
    setFullScreen(false);
    requestAnimationFrame(() => {
      if (panelBodyRef.current) panelBodyRef.current.scrollTop = savedPanelScrollRef.current;
    });
  }, []);

  const openCaptionWrite = useCallback(
    (index: number) => {
      model.transport.pause();
      const cards = model.rows.captions.cards;
      const safeIdx = Math.max(0, Math.min(cards.length - 1, index));
      const card = cards[safeIdx];
      if (!card) return;
      model.select({ row: "captions", id: card.id });
      const now = model.transport.clock.now();
      if (now < card.startMs || now >= card.endMs) {
        model.transport.seek(card.startMs + Math.min(200, Math.floor((card.endMs - card.startMs) / 3)));
      }
      setWriteState({ kind: "caption", index: card.index });
    },
    [model],
  );

  const openHeadlineWrite = useCallback(
    (line: 1 | 2) => {
      model.transport.pause();
      const endMs = Math.min(model.headline.value.durationMs, model.transport.durationMs);
      const now = model.transport.clock.now();
      if (now >= endMs) model.transport.seek(Math.min(300, Math.floor(endMs / 2)));
      setWriteState({ kind: "headline", line });
    },
    [model],
  );

  const openNameWrite = useCallback(() => {
    model.transport.pause();
    setWriteState({ kind: "name" });
  }, [model.transport]);

  const openToolTab = useCallback(
    (tabId: TimelineTab) => {
      setFullScreen(false);
      setWriteState(null);
      setListOpen(false);
      setAllRowsOpen(false);
      if (model.exporting.isOpen) model.exporting.close();
      model.panel.open(tabId);
    },
    [model.exporting, model.panel],
  );

  const closeActiveTool = useCallback(() => {
    model.panel.close();
  }, [model.panel]);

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

  const selectedCaptionIdx =
    model.selection?.row === "captions"
      ? model.rows.captions.cards.find((card) => card.id === model.selection!.id)?.index ?? 0
      : 0;

  const showTopBar = mode !== "full" && !(mode === "write" && (vp.low || vp.keyboardOpen));
  const showCommandBar = mode === "home";
  const showBottomTransport = mode === "home" && !vp.compact;
  const showTimeline = mode === "home" || mode === "rows";
  const showToolRail = mode === "home" || mode === "tool";
  const showBottomExport = mode === "home" && !vp.compact;

  const activeTabIdx = TOOL_TABS.findIndex((t) => t.id === model.panel.tab);
  const focusableTabIdx = mode === "tool" && activeTabIdx >= 0 ? activeTabIdx : 0;

  return (
    <div
      ref={rootRef}
      className={[
        "te-ph",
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
        <div className="te-ph-notices-slot">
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
              if (target?.closest("button, input, [role=slider]")) return;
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
            onOpenList={() => {
              if (model.panel.isOpen) model.panel.close();
              if (model.exporting.isOpen) model.exporting.close();
              setAllRowsOpen(false);
              setListOpen(true);
            }}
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
        <div className="te-ph-cmd-row">
          <PhoneCommandRow
            model={model}
            hideIcons={vp.narrow}
            onWriteCaption={() => openCaptionWrite(selectedCaptionIdx)}
            onWriteHeadline={() => openHeadlineWrite(1)}
          />
        </div>
      )}

      {/* All-rows header bar */}
      {mode === "rows" && (
        <div className="te-ph-rows-head">
          {vp.veryLow ? (
            <GoButton className="te-ph-go is-vlow" icon="down" onClick={model.exporting.open}>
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
            <button type="button" className="te-ph-done" onClick={() => setAllRowsOpen(false)}>
              เสร็จ
            </button>
          </div>
        </div>
      )}

      {/* Black timeline slot (task 2 plugged in here) */}
      {showTimeline && (
        <section
          ref={timelineSlotRef}
          className="te-ph-tl-slot"
          aria-label="เส้นเวลา"
        >
          <div className="te-ph-tl-body">
            <Timeline model={model} phone rows={mode === "rows" ? ALL_ROWS : HOME_ROWS} />
          </div>
          {mode === "home" && (
            <div className="te-ph-tl-lane">
              <button
                type="button"
                className="te-ph-rows-btn"
                onClick={() => setAllRowsOpen(true)}
              >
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

      {/* Open tool slot (tasks 5 & 6 plugged in here). "ส่งออกคลิป" is hidden so "เสร็จ" is the sole primary action. */}
      {mode === "tool" && (
        <section className="te-ph-panel" aria-label={TAB_TITLE[model.panel.tab]}>
          <div className="te-ph-panel-head">
            <h2>{TAB_TITLE[model.panel.tab]}</h2>
            <button type="button" className="te-ph-done" onClick={closeActiveTool}>
              เสร็จ
            </button>
          </div>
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
          onClose={() => setListOpen(false)}
        />
      )}

      {/* Export box slot (task 7 plugged in here). Kept mounted and hidden when closed. */}
      <div className="te-ph-export-slot" hidden={mode !== "export"}>
        <ExportBox model={model} phone />
      </div>

      {/* Keyboard-docked writing bar */}
      {mode === "write" && writeState && (
        <PhoneWriteBar
          key={`${writeState.kind}-${writeState.kind === "caption" ? writeState.index : 0}`}
          model={model}
          kind={writeState.kind}
          captionIndex={writeState.kind === "caption" ? writeState.index : selectedCaptionIdx}
          headlineFocusLine={writeState.kind === "headline" ? writeState.line : 1}
          onDone={() => setWriteState(null)}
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
          <GoButton className="te-ph-go" icon="down" onClick={model.exporting.open}>
            {exportButtonLabel(model)}
          </GoButton>
        </div>
      )}
    </div>
  );
}
