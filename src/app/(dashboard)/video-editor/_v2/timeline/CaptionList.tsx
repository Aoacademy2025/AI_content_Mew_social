"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { TeIcon } from "./icons";
import {
  press,
  type CaptionCard,
  type CaptionListProps,
  type PictureCard,
  type TimelineClock,
} from "./types";
import { useModalDialog } from "./use-modal-dialog";
import "./frame.css";

function fmtTime(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1_000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

/** Subscribes to `clock` and only triggers a re-render when the active caption id actually changes. */
function useActiveCaptionId(clock: TimelineClock, cards: readonly CaptionCard[]): string | null {
  const find = () => {
    const now = clock.now();
    const hit = cards.find((card) => now >= card.startMs && now < card.endMs);
    return hit?.id ?? null;
  };
  return useSyncExternalStore(clock.subscribe, find, find);
}

type CaptionGroup = {
  key: string;
  picture: PictureCard | null;
  cards: CaptionCard[];
};

type EdgeCaps = {
  overflows: boolean;
  up: number;
  down: number;
  topCutPx: number;
  topPadPx: number;
  bottomH: number;
  firstHiddenTop: number | null;
  prevPageTop: number | null;
};

const NO_CAPS: EdgeCaps = {
  overflows: false,
  up: 0,
  down: 0,
  topCutPx: 0,
  topPadPx: 0,
  bottomH: 0,
  firstHiddenTop: null,
  prevPageTop: null,
};

const CAP_MIN_H = 40;
const ROWS_BASE_PAD_TOP = 6;

const CaptionRowItem = memo(function CaptionRowItem({
  card,
  afterCard,
  previewActive,
  isSelected,
  isCurrent,
  hasOverride,
  onSelect,
  onChangeText,
}: {
  card: CaptionCard;
  afterCard: CaptionCard | null;
  previewActive: boolean;
  isSelected: boolean;
  isCurrent: boolean;
  hasOverride: boolean;
  onSelect: (card: CaptionCard) => void;
  onChangeText: (index: number, text: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  if (previewActive) {
    if (!afterCard) {
      return (
        <div className="te-rw-if te-rw-gone" data-caption-id={card.id} data-te-preview-gone="">
          <time>{fmtTime(card.startMs)}</time>
          <span className="te-rw-text">{card.empty ? "ซับว่าง" : card.text}</span>
        </div>
      );
    }
    const changed =
      afterCard.text !== card.text || afterCard.startMs !== card.startMs || afterCard.endMs !== card.endMs;
    return (
      <div
        className={cn("te-rw-if", changed && "te-rw-big")}
        data-caption-id={card.id}
        data-te-preview-changed={changed ? "" : undefined}
      >
        <time>{fmtTime(afterCard.startMs)}</time>
        <span className="te-rw-text">{afterCard.empty ? "ซับว่าง" : afterCard.text}</span>
      </div>
    );
  }

  if (isSelected) {
    return (
      <div className="te-rw-on" data-caption-id={card.id} data-selected="true">
        <time>{fmtTime(card.startMs)}</time>
        <input
          ref={inputRef}
          type="text"
          className="te-rw-input"
          aria-label={`ข้อความซับ ${card.number}`}
          placeholder="พิมพ์ข้อความซับ"
          spellCheck={false}
          value={card.text}
          onChange={(event) => onChangeText(card.index, event.target.value)}
        />
        {card.byAgent ? <span className="te-agent-tag">AI แก้</span> : null}
        {hasOverride ? <TeIcon name="pal" className="te-rw-pal" /> : null}
        <button
          type="button"
          className="te-ib"
          aria-label={`แก้คำซับ ${card.number}`}
          title="แก้คำ"
          onClick={() => {
            inputRef.current?.focus();
            inputRef.current?.select();
          }}
        >
          <TeIcon name="pen" />
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      className={cn("te-rw", isCurrent && "te-rw-now")}
      data-caption-id={card.id}
      onClick={() => onSelect(card)}
    >
      <time>{fmtTime(card.startMs)}</time>
      <span className={cn("te-rw-text", card.empty && "te-rw-empty")}>
        {card.empty ? "ซับว่าง — กดเพื่อพิมพ์" : card.text}
      </span>
      {card.byAgent ? <span className="te-agent-tag">AI แก้</span> : null}
      {hasOverride ? <TeIcon name="pal" className="te-rw-pal" /> : null}
      <TeIcon name="pen" className="te-rw-pen" />
    </button>
  );
});

export function CaptionList({ model, layout }: CaptionListProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const rowsBoxRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const rowsInnerRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [follow, setFollow] = useState(true);
  const [caps, setCaps] = useState<EdgeCaps>(NO_CAPS);
  const capsRef = useRef<EdgeCaps>(NO_CAPS);
  const autoScrollingRef = useRef(false);
  const autoScrollFrameRef = useRef<number | null>(null);

  useEffect(() => {
    capsRef.current = caps;
  }, [caps]);

  const markAutoScroll = useCallback(() => {
    autoScrollingRef.current = true;
    if (autoScrollFrameRef.current !== null) cancelAnimationFrame(autoScrollFrameRef.current);
    autoScrollFrameRef.current = requestAnimationFrame(() => {
      autoScrollFrameRef.current = requestAnimationFrame(() => {
        autoScrollingRef.current = false;
        autoScrollFrameRef.current = null;
      });
    });
  }, []);

  useEffect(() => () => {
    if (autoScrollFrameRef.current !== null) cancelAnimationFrame(autoScrollFrameRef.current);
  }, []);

  const cards = model.rows.captions.cards;
  const pictures = model.rows.pictures.cards;
  const previewDone = model.commandPreview.shown?.done ?? null;
  const activeCaptionId = useActiveCaptionId(model.transport.clock, cards);
  const playing = model.transport.playing;

  const previewMap = useMemo(() => {
    if (!previewDone) return null;
    return new Map(previewDone.rows.captions.cards.map((c) => [c.id, c] as const));
  }, [previewDone]);

  const groups = useMemo((): CaptionGroup[] => {
    if (pictures.length === 0) {
      return cards.length > 0 ? [{ key: "bare", picture: null, cards }] : [];
    }
    const result: CaptionGroup[] = [];
    for (const card of cards) {
      const pic =
        pictures.find((p) => card.startMs >= p.startMs && card.startMs < p.endMs)
        ?? pictures.find((p) => card.startMs <= p.endMs)
        ?? pictures[pictures.length - 1]
        ?? null;
      const key = pic ? pic.id : "none";
      const last = result[result.length - 1];
      if (last && last.key === key) last.cards.push(card);
      else result.push({ key, picture: pic, cards: [card] });
    }
    return result;
  }, [cards, pictures]);

  const selectedCaptionId = previewDone
    ? (previewDone.selection?.row === "captions" ? previewDone.selection.id : null)
    : (model.selection?.row === "captions" ? model.selection.id : null);

  const drawerOpen = Boolean(layout.list?.isOpen);

  const closeDrawer = useCallback(() => {
    layout.list?.setOpen(false);
  }, [layout.list]);

  useModalDialog({
    open: drawerOpen,
    dialogRef: drawerRef,
    onEscape: closeDrawer,
    fallbackFocus: () => toggleRef.current,
  });

  // Compute whole-line edge caps ("ก่อนหน้า N แผ่น" / "อีก N แผ่น") laid OVER the top & bottom
  // of `.te-rows` without changing `.te-rows` height or ever covering a focused, selected/edited, or playing row.
  const measureCaps = useCallback(() => {
    const box = rowsBoxRef.current;
    const rows = rowsRef.current;
    if (!box || !rows) return;
    const boxH = box.clientHeight;
    if (boxH <= 0) return;

    const scrollTop = rows.scrollTop;
    const rowsRect = rows.getBoundingClientRect();
    const curPadTop = Math.max(0, (parseFloat(getComputedStyle(rows).paddingTop) || ROWS_BASE_PAD_TOP) - ROWS_BASE_PAD_TOP);
    const activeEl = document.activeElement;
    const rowEls = [...rows.querySelectorAll<HTMLElement>("[data-caption-id]")];
    const metrics = rowEls.map((el) => {
      const r = el.getBoundingClientRect();
      const isSelected = el.dataset.selected === "true";
      const isNow = el.classList.contains("te-rw-now") && playing;
      const hasFocus = Boolean(activeEl && el.contains(activeEl));
      return {
        top: r.top - rowsRect.top + scrollTop - curPadTop - (isSelected ? 4 : 0),
        bottom: r.bottom - rowsRect.top + scrollTop - curPadTop + (isSelected ? 8 : 0),
        protected: isSelected || isNow || hasFocus,
      };
    });

    if (metrics.length === 0) {
      setCaps((prev) => (!prev.overflows && prev.up === 0 && prev.down === 0 ? prev : NO_CAPS));
      return;
    }

    // Track focused non-caption control inside `.te-rows` (e.g. a picture thumbnail button)
    // so neither edge cap ever covers it while focused.
    let activeThumb: { top: number; bottom: number } | null = null;
    if (activeEl instanceof HTMLElement && rows.contains(activeEl) && !activeEl.closest("[data-caption-id]")) {
      const ar = activeEl.getBoundingClientRect();
      if (ar.height > 0) {
        activeThumb = {
          top: ar.top - rowsRect.top + scrollTop - curPadTop,
          bottom: ar.bottom - rowsRect.top + scrollTop - curPadTop,
        };
      }
    }

    const firstTop = metrics[0].top;
    const lastBottom = metrics[metrics.length - 1].bottom;
    const overflows = lastBottom > boxH + 1;
    if (!overflows) {
      setCaps((prev) => (
        !prev.overflows && prev.up === 0 && prev.down === 0 && prev.bottomH === 0 && prev.topCutPx === 0 && prev.topPadPx === 0
          ? prev
          : NO_CAPS
      ));
      return;
    }

    // Top edge: paper-coloured cap laid OVER the top of `.te-rows`.
    // When a row right above a protected (selected/playing/focused) row is cut at the top and fewer than
    // CAP_MIN_H pixels sit above that protected row, add `topPadPx` to `.te-rows` so the protected row
    // stays completely clear below the 40px top cap while the cut row above is cleanly covered and counted.
    const hasUp = scrollTop > firstTop + 2;
    let topCapTotalH = 0;
    let topPadPx = 0;
    let up = 0;
    let prevTarget: number | null = null;
    if (hasUp) {
      const baseTopEnd = scrollTop + CAP_MIN_H;
      const protAbove = metrics.find((m) => m.protected && m.bottom > scrollTop + 1 && m.top < baseTopEnd - 1);
      const thumbBlocksTop = Boolean(activeThumb && activeThumb.bottom > scrollTop + 1 && activeThumb.top < baseTopEnd - 1);
      if (protAbove && !thumbBlocksTop && protAbove.top >= scrollTop - 1) {
        topPadPx = Math.max(0, Math.ceil(baseTopEnd - protAbove.top));
        topCapTotalH = CAP_MIN_H;
      } else if (!protAbove && !thumbBlocksTop) {
        let extra = 0;
        const cutTop = metrics.find((m) => m.top < baseTopEnd - 1 && m.bottom > baseTopEnd + 1);
        if (cutTop && !cutTop.protected) {
          extra = Math.min(Math.ceil(cutTop.bottom - baseTopEnd), Math.max(0, boxH - CAP_MIN_H - CAP_MIN_H - 44));
        }
        const coverEnd = baseTopEnd + extra;
        const extraBlocked =
          metrics.some((m) => m.protected && m.bottom > scrollTop + 1 && m.top < coverEnd - 1)
          || Boolean(activeThumb && activeThumb.bottom > scrollTop + 1 && activeThumb.top < coverEnd - 1);
        topCapTotalH = CAP_MIN_H + (extraBlocked ? 0 : extra);
      }

      if (topCapTotalH > 0) {
        const visibleTopEdge = scrollTop + topCapTotalH - topPadPx;
        const prevRows = metrics.filter((m) => m.top < visibleTopEdge - 1);
        up = prevRows.length;
        if (up === 0) {
          topCapTotalH = 0;
          topPadPx = 0;
        } else {
          // Place the last hidden row above flush at the bottom visible edge (`boxH - CAP_MIN_H`)
          // so pressing "ก่อนหน้า" never skips a single caption going upwards.
          const lastHiddenUp = prevRows[prevRows.length - 1];
          const idealTop = Math.ceil(lastHiddenUp.bottom) - (boxH - CAP_MIN_H);
          prevTarget = idealTop <= 0 ? 0 : idealTop;
        }
      }
    }
    const visibleTop = scrollTop + topCapTotalH - topPadPx;

    // Bottom edge: paper-coloured cap laid OVER the bottom of `.te-rows` reaching up to the top of the first cut row.
    const effectiveLastBottom = lastBottom + topPadPx;
    const hasDown = effectiveLastBottom > scrollTop + boxH + 1;
    let bottomH = 0;
    if (hasDown) {
      const maxRowsH = Math.max(0, boxH - CAP_MIN_H);
      const limit = scrollTop + maxRowsH - topPadPx;
      const firstCut = metrics.find((m) => m.bottom > limit + 1);
      if (!firstCut) {
        bottomH = CAP_MIN_H;
      } else if (firstCut.top < limit - 1) {
        if (firstCut.protected) {
          const roomBelow = boxH - (firstCut.bottom + topPadPx - scrollTop);
          bottomH = roomBelow >= CAP_MIN_H ? Math.floor(roomBelow) : 0;
        } else if (firstCut.top > visibleTop + 40) {
          bottomH = Math.ceil(boxH - (firstCut.top + topPadPx - scrollTop));
        } else {
          bottomH = CAP_MIN_H;
        }
      } else {
        bottomH = CAP_MIN_H;
      }
      // Never cover a focused picture thumbnail button with the bottom cap.
      if (bottomH > 0 && activeThumb) {
        const visibleBottomBase = scrollTop + boxH - bottomH - topPadPx;
        if (activeThumb.bottom > visibleBottomBase + 1 && activeThumb.top < scrollTop + boxH - topPadPx - 1) {
          const roomBelowThumb = boxH - (activeThumb.bottom + topPadPx - scrollTop);
          bottomH = roomBelowThumb >= CAP_MIN_H ? Math.floor(roomBelowThumb) : 0;
        }
      }
    }

    const visibleBottom = scrollTop + Math.max(0, boxH - bottomH) - topPadPx;
    const hiddenBelow = bottomH > 0 ? metrics.filter((m) => m.bottom > visibleBottom + 1) : [];
    const down = hiddenBelow.length;
    const firstHiddenTop = hiddenBelow[0] ? Math.max(0, Math.floor(hiddenBelow[0].top)) : null;

    const next: EdgeCaps = {
      overflows: true,
      up,
      down,
      topCutPx: topCapTotalH,
      topPadPx,
      bottomH: down > 0 ? bottomH : 0,
      firstHiddenTop,
      prevPageTop: prevTarget !== null ? Math.max(0, Math.floor(prevTarget)) : null,
    };

    setCaps((prev) => (
      prev.overflows === next.overflows
      && prev.up === next.up
      && prev.down === next.down
      && prev.topCutPx === next.topCutPx
      && prev.topPadPx === next.topPadPx
      && prev.bottomH === next.bottomH
      && prev.firstHiddenTop === next.firstHiddenTop
      && prev.prevPageTop === next.prevPageTop
        ? prev
        : next
    ));
  }, [playing]);

  useLayoutEffect(() => {
    const box = rowsBoxRef.current;
    if (!box) return;
    const run = () => measureCaps();
    const frame = requestAnimationFrame(run);
    const ro = new ResizeObserver(run);
    ro.observe(box);
    if (rowsInnerRef.current) ro.observe(rowsInnerRef.current);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [measureCaps, cards.length, selectedCaptionId, activeCaptionId, previewDone, drawerOpen]);

  // Follow active caption while playing
  useEffect(() => {
    if (!follow || !activeCaptionId || !playing) return;
    const container = rowsRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`[data-caption-id="${CSS.escape(activeCaptionId)}"]`);
    if (!target) return;
    markAutoScroll();
    target.scrollIntoView({ block: "nearest" });
    requestAnimationFrame(measureCaps);
  }, [follow, activeCaptionId, playing, measureCaps, markAutoScroll]);

  // Scroll selected caption into view when selection changes
  useEffect(() => {
    if (model.selection?.row !== "captions") return;
    const container = rowsRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`[data-caption-id="${CSS.escape(model.selection.id)}"]`);
    if (!target) return;
    markAutoScroll();
    target.scrollIntoView({ block: "nearest" });
    requestAnimationFrame(measureCaps);
  }, [model.selection, measureCaps, markAutoScroll]);

  const handleSelectCaption = (card: CaptionCard) => {
    model.transport.pause();
    setFollow(true);
    model.select({ row: "captions", id: card.id });
  };

  const handleScroll = () => {
    if (!autoScrollingRef.current && playing && follow) setFollow(false);
    measureCaps();
  };

  const handleFocusInRows = (event: React.FocusEvent<HTMLDivElement>) => {
    const rows = rowsRef.current;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (rows && target && rows.contains(target)) {
      const rowsRect = rows.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const cur = capsRef.current;
      const topGuard = cur.topCutPx > 0 ? cur.topCutPx : 0;
      const botGuard = cur.bottomH > 0 ? cur.bottomH : (cur.overflows ? CAP_MIN_H : 0);
      const safeBottom = rowsRect.bottom - botGuard;
      const safeTop = rowsRect.top + topGuard;

      if (botGuard > 0 && targetRect.bottom > safeBottom - 1) {
        markAutoScroll();
        rows.scrollTop += Math.ceil(targetRect.bottom - safeBottom) + 6;
      } else if (topGuard > 0 && targetRect.top < safeTop + 1) {
        markAutoScroll();
        rows.scrollTop = Math.max(0, rows.scrollTop - Math.ceil(safeTop - targetRect.top) - 6);
      }
    }
    measureCaps();
  };

  const scrollUp = () => {
    const rows = rowsRef.current;
    if (!rows) return;
    markAutoScroll();
    rows.scrollTop = caps.prevPageTop ?? Math.max(0, rows.scrollTop - Math.max(80, rows.clientHeight - CAP_MIN_H));
    requestAnimationFrame(measureCaps);
  };

  const scrollDown = () => {
    const rows = rowsRef.current;
    if (!rows) return;
    markAutoScroll();
    // Leave room for the top cap (`CAP_MIN_H`) so the first hidden row lands flush below it, never covered.
    rows.scrollTop = caps.firstHiddenTop !== null
      ? Math.max(0, caps.firstHiddenTop - CAP_MIN_H)
      : (rows.scrollTop + Math.max(80, rows.clientHeight - CAP_MIN_H));
    requestAnimationFrame(measureCaps);
  };

  const listContent = (
    <>
      <div ref={rowsBoxRef} className="te-rows-box">
        <div
          ref={rowsRef}
          className="te-rows"
          data-overflow={caps.overflows ? "true" : undefined}
          style={caps.topPadPx > 0 ? { paddingTop: ROWS_BASE_PAD_TOP + caps.topPadPx } : undefined}
          onScroll={handleScroll}
          onFocusCapture={handleFocusInRows}
          onBlurCapture={measureCaps}
        >
          <div ref={rowsInnerRef}>
            {groups.map((group) => {
              const pic = group.picture;
              const picSelected = !previewDone && model.selection?.row === "pictures" && model.selection.id === pic?.id;
              const strip = pic?.strip ?? null;
              return (
                <div key={group.key} className="te-cap-group" data-bare={!pic ? "true" : undefined}>
                  {pic ? (
                    <button
                      type="button"
                      className="te-cap-thumb"
                      aria-label={`ภาพที่ ${pic.number}`}
                      data-selected={picSelected ? "true" : undefined}
                      onClick={() => model.select({ row: "pictures", id: pic.id })}
                    >
                      {strip ? (
                        strip.still ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={strip.src} alt="" loading="lazy" />
                        ) : (
                          <video
                            src={strip.startSec > 0 ? `${strip.src}#t=${strip.startSec}` : strip.src}
                            muted
                            playsInline
                            preload="metadata"
                            aria-hidden="true"
                          />
                        )
                      ) : null}
                    </button>
                  ) : null}
                  <div className="te-cap-col">
                    {group.cards.map((card) => (
                      <CaptionRowItem
                        key={card.id}
                        card={card}
                        afterCard={previewMap ? (previewMap.get(card.id) ?? null) : null}
                        previewActive={previewDone !== null}
                        isSelected={selectedCaptionId === card.id}
                        isCurrent={activeCaptionId === card.id}
                        hasOverride={Boolean(model.words.overrides[card.index])}
                        onSelect={handleSelectCaption}
                        onChangeText={model.words.setText}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {caps.up > 0 ? (
          <div
            className="te-mr te-mr-top"
            data-te-cap-up={caps.up}
            style={{ height: caps.topCutPx }}
          >
            <button type="button" className="te-mr-btn" onClick={scrollUp}>
              <TeIcon name="dn" className="te-ud" />
              <span>ก่อนหน้า {caps.up} แผ่น</span>
            </button>
          </div>
        ) : null}

        {caps.down > 0 ? (
          <div
            className="te-mr te-mr-bottom"
            data-te-cap-down={caps.down}
            style={{ height: caps.bottomH }}
          >
            <button type="button" className="te-mr-btn" onClick={scrollDown}>
              <TeIcon name="dn" />
              <span>อีก {caps.down} แผ่น</span>
            </button>
          </div>
        ) : null}
      </div>

      {!follow && playing ? (
        <div className="te-follow-bar">
          <button
            type="button"
            className="te-lk"
            onClick={() => setFollow(true)}
          >
            <TeIcon name="dn" />
            <span>ตามซับที่กำลังเล่น</span>
          </button>
        </div>
      ) : null}
    </>
  );

  // Below 1280px: caption list stands behind a button and opens in a drawer
  if (layout.list) {
    const listToggle = layout.list;
    return (
      <div className="te-list-narrow">
        <button
          ref={toggleRef}
          type="button"
          className="te-list-toggle"
          aria-label="ซับทั้งหมด"
          aria-expanded={listToggle.isOpen}
          aria-haspopup="dialog"
          onClick={() => listToggle.setOpen(!listToggle.isOpen)}
        >
          <TeIcon name="sub" />
          <span>ซับ</span>
          <span className="te-list-toggle-cnt">{cards.length}</span>
        </button>

        {listToggle.isOpen ? (
          <>
            <div className="te-backdrop" aria-hidden="true" onClick={closeDrawer} />
            <div
              ref={drawerRef}
              role="dialog"
              aria-modal="true"
              aria-label="ซับทั้งหมด"
              tabIndex={-1}
              className="te-list-drawer"
            >
              <div className="te-list-drawer-head">
                <h2>
                  ซับ <small>{cards.length} แผ่น</small>
                </h2>
                <div className="te-list-drawer-actions">
                  <button
                    type="button"
                    className="te-lk"
                    aria-disabled={!model.words.add.available || undefined}
                    onClick={() => press(model.words.add, model.say)}
                  >
                    <TeIcon name="plus" />
                    <span>เพิ่มซับ</span>
                  </button>
                  <button
                    type="button"
                    className="te-ib"
                    aria-label="ปิดรายการซับ"
                    onClick={closeDrawer}
                  >
                    <TeIcon name="x" />
                  </button>
                </div>
              </div>
              {listContent}
            </div>
          </>
        ) : null}
      </div>
    );
  }

  // Wide (>= 1280px): always visible with resizable right border
  const listSize = layout.sizes.list;
  const currentPx = listSize.px ?? listSize.min;

  return (
    <div ref={wrapRef} className="te-list-wrap">
      <div className="te-lh">
        <h2>
          ซับ <small>{cards.length} แผ่น</small>
        </h2>
        <button
          type="button"
          className="te-lk"
          aria-disabled={!model.words.add.available || undefined}
          onClick={() => press(model.words.add, model.say)}
        >
          <TeIcon name="plus" />
          <span>เพิ่มซับ</span>
        </button>
      </div>

      {listContent}

      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="ปรับความกว้างรายการซับ"
        aria-valuemin={listSize.min}
        aria-valuemax={listSize.max}
        aria-valuenow={currentPx}
        data-dragging={dragging ? "true" : undefined}
        className="te-sep te-sep-v te-sep-list"
        onDoubleClick={() => listSize.set(null)}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          const startW = wrapRef.current?.offsetWidth ?? listSize.min;
          dragRef.current = { startX: event.clientX, startW };
          setDragging(true);
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag) return;
          listSize.set(drag.startW + (event.clientX - drag.startX));
        }}
        onPointerUp={() => { dragRef.current = null; setDragging(false); }}
        onPointerCancel={() => { dragRef.current = null; setDragging(false); }}
        onLostPointerCapture={() => { dragRef.current = null; setDragging(false); }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 48 : 16;
          const now = wrapRef.current?.offsetWidth ?? listSize.min;
          if (event.key === "ArrowRight") {
            event.preventDefault();
            listSize.set(now + step);
          } else if (event.key === "ArrowLeft") {
            event.preventDefault();
            listSize.set(now - step);
          } else if (event.key === "Home") {
            event.preventDefault();
            listSize.set(listSize.min);
          } else if (event.key === "End") {
            event.preventDefault();
            listSize.set(listSize.max);
          } else if (event.key === "0" || event.key === "Backspace") {
            event.preventDefault();
            listSize.set(null);
          }
        }}
      />
    </div>
  );
}
