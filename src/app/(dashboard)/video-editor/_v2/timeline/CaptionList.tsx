"use client";

import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { TeIcon } from "./icons";
import {
  press,
  type CaptionCard,
  type CaptionListProps,
  type PictureCard,
  type TimelineClock,
} from "./types";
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
  const rowsRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [follow, setFollow] = useState(true);
  const autoScrollingRef = useRef(false);

  const cards = model.rows.captions.cards;
  const pictures = model.rows.pictures.cards;
  const previewDone = model.commandPreview.shown?.done ?? null;
  const activeCaptionId = useActiveCaptionId(model.transport.clock, cards);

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

  // Follow active caption while playing
  useEffect(() => {
    if (!follow || !activeCaptionId || !model.transport.playing) return;
    const container = rowsRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`[data-caption-id="${CSS.escape(activeCaptionId)}"]`);
    if (!target) return;
    autoScrollingRef.current = true;
    target.scrollIntoView({ block: "nearest" });
    requestAnimationFrame(() => { autoScrollingRef.current = false; });
  }, [follow, activeCaptionId, model.transport.playing]);

  // Scroll selected caption into view when selection changes
  useEffect(() => {
    if (model.selection?.row !== "captions") return;
    const container = rowsRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`[data-caption-id="${CSS.escape(model.selection.id)}"]`);
    if (!target) return;
    autoScrollingRef.current = true;
    target.scrollIntoView({ block: "nearest" });
    requestAnimationFrame(() => { autoScrollingRef.current = false; });
  }, [model.selection]);

  // Close drawer on Escape when narrow (< 1280px)
  useEffect(() => {
    if (!layout.list?.isOpen) return;
    drawerRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        layout.list?.setOpen(false);
        requestAnimationFrame(() => toggleRef.current?.focus({ preventScroll: true }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layout.list]);

  const handleSelectCaption = (card: CaptionCard) => {
    model.transport.pause();
    setFollow(true);
    model.select({ row: "captions", id: card.id });
  };

  const handleScroll = () => {
    if (autoScrollingRef.current) return;
    if (model.transport.playing && follow) setFollow(false);
  };

  const selectedCaptionId = previewDone
    ? (previewDone.selection?.row === "captions" ? previewDone.selection.id : null)
    : (model.selection?.row === "captions" ? model.selection.id : null);

  const listContent = (
    <>
      <div ref={rowsRef} className="te-rows" onScroll={handleScroll}>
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
      {!follow && model.transport.playing ? (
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
            <div className="te-backdrop" aria-hidden="true" onClick={() => listToggle.setOpen(false)} />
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
                    onClick={() => {
                      listToggle.setOpen(false);
                      requestAnimationFrame(() => toggleRef.current?.focus({ preventScroll: true }));
                    }}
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
