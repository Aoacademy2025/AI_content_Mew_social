"use client";

/**
 * Side column to the right of the 9:16 clip frame.
 * Adapts to each phone mode (`home`, `rows`, `list`, `tool`, `export`, `write`):
 * - `home` (standard): "ซับทั้งหมด" button, live scrollable caption list, "ดูเต็มจอ"
 * - `home` (compact / short height): play+time, segmented bar+mute, "ซับทั้งหมด", "ดูเต็มจอ", export button
 * - `rows` / `list`: play+time + full-screen icon, stacked command row, (export button in `rows`)
 * - `tool`: play+time + full-screen icon + contextual stepper/summary for the open tab
 * - `write`: mini caption list while editing a caption/name; steps aside while writing a headline
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { GoButton } from "@/components/create/kit";
import { press, useTime, type TimelineEditorModel } from "../types";
import { PhoneCommandRow } from "./PhoneCommandRow";
import { PhoneTransportBar } from "./PhoneTransportBar";
import { formatMinutesSeconds, formatSecondsOneDecimal } from "./phone-format";
import { PhoneIcon } from "./phone-icons";
import type { PhoneMode, PhoneViewportState, PhoneWriteKind } from "./use-phone-viewport";

const MIN_CAP_ROW_PX = 46;
const MAX_CAP_ROW_PX = 56;

function MiniCaptionRows({
  model,
  editing,
  onEditCaption,
}: {
  model: TimelineEditorModel;
  editing: boolean;
  onEditCaption: (cardId: string) => void;
}) {
  const nowMs = useTime(model.transport.clock);
  const cards = model.rows.captions.cards;
  const spokenIdx = cards.findIndex((card) => nowMs >= card.startMs && nowMs < card.endMs);
  const selectedId = model.selection?.row === "captions" ? model.selection.id : null;
  const selectedIdx = selectedId ? cards.findIndex((card) => card.id === selectedId) : -1;
  const listRef = useRef<HTMLDivElement>(null);
  const [rowsLayout, setRowsLayout] = useState<{ count: number; rowH: number }>({ count: 3, rowH: MIN_CAP_ROW_PX });
  const [scrollStart, setScrollStart] = useState(0);

  // Measure the parent column and snap the list height to an exact whole number of rows
  // so the last visible row is never sliced through its letters (at any phone size or with a notice strip).
  useLayoutEffect(() => {
    const box = listRef.current;
    const col = box?.parentElement;
    if (!box || !col) return;
    const measure = () => {
      const colStyle = getComputedStyle(col);
      const padY = (parseFloat(colStyle.paddingTop) || 0) + (parseFloat(colStyle.paddingBottom) || 0);
      const gap = parseFloat(colStyle.rowGap || colStyle.gap) || 0;
      let otherH = 0;
      let otherCount = 0;
      for (const child of Array.from(col.children)) {
        if (child === box) continue;
        otherH += (child as HTMLElement).offsetHeight;
        otherCount++;
      }
      const avail = Math.floor(col.clientHeight - padY - otherH - gap * otherCount);
      if (avail < MIN_CAP_ROW_PX) {
        setRowsLayout((prev) => (prev.count === 0 ? prev : { count: 0, rowH: MIN_CAP_ROW_PX }));
        return;
      }
      const count = Math.max(1, Math.floor(avail / MIN_CAP_ROW_PX));
      const rowH = Math.min(MAX_CAP_ROW_PX, Math.floor(avail / count));
      setRowsLayout((prev) => (prev.count === count && prev.rowH === rowH ? prev : { count, rowH }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(col);
    return () => ro.disconnect();
  }, [editing]);

  // Snap scrollTop to a whole row boundary so both the spoken and selected captions stay in view cleanly.
  useEffect(() => {
    const box = listRef.current;
    if (!box || rowsLayout.count <= 0) return;
    const { count, rowH } = rowsLayout;
    const anchor = spokenIdx >= 0 ? spokenIdx : Math.max(0, selectedIdx);
    let startRow = anchor - Math.floor((count - 1) / 2);
    if (selectedIdx >= 0 && Math.abs(selectedIdx - anchor) < count) {
      startRow = Math.max(
        Math.max(selectedIdx, anchor) - count + 1,
        Math.min(Math.min(selectedIdx, anchor), startRow),
      );
    }
    const maxStart = Math.max(0, cards.length - count);
    const clampedStart = Math.max(0, Math.min(maxStart, startRow));
    box.scrollTop = clampedStart * rowH;
    setScrollStart(clampedStart);
  }, [selectedIdx, spokenIdx, cards.length, rowsLayout]);

  return (
    <div
      ref={listRef}
      className="te-ph-caps-scroll"
      role="list"
      aria-label="รายการซับ"
      hidden={rowsLayout.count === 0}
      onScroll={(event) => {
        const next = Math.round(event.currentTarget.scrollTop / rowsLayout.rowH);
        setScrollStart((prev) => (prev === next ? prev : next));
      }}
      style={{
        "--ph-cr": `${rowsLayout.rowH}px`,
        height: rowsLayout.count > 0 ? `${rowsLayout.count * rowsLayout.rowH}px` : "0px",
      } as CSSProperties}
    >
      {cards.map((card, index) => {
        const isSelected = selectedId === card.id;
        const isSpoken = index === spokenIdx;
        const isVisible = index >= scrollStart && index < scrollStart + rowsLayout.count;
        return (
          <div key={card.id} role="listitem" className="te-ph-cap-item" data-offscreen={!isVisible ? "true" : undefined}>
            <button
              type="button"
              className={[
                "te-ph-cap-row",
                isSelected ? "is-selected" : "",
                isSpoken ? "is-now" : "",
                card.empty ? "is-empty" : "",
              ].filter(Boolean).join(" ")}
              aria-current={isSpoken ? "true" : undefined}
              onClick={() => {
                if (editing || isSelected) {
                  model.select({ row: "captions", id: card.id });
                  onEditCaption(card.id);
                } else {
                  model.select({ row: "captions", id: card.id });
                  if (nowMs < card.startMs || nowMs >= card.endMs) {
                    model.transport.seek(card.startMs + Math.min(200, Math.floor((card.endMs - card.startMs) / 3)));
                  }
                }
              }}
            >
              <span className="te-ph-cap-plate">
                <span className="te-ph-cap-text" data-te-dots>
                  {card.text || "ซับว่าง"}
                </span>
                {isSelected && !editing && <PhoneIcon name="pen" className="te-ph-cap-pen" />}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

function ToolSideContext({
  model,
  low,
  onEditCaption,
  onEditHeadline,
}: {
  model: TimelineEditorModel;
  low: boolean;
  onEditCaption: (cardId: string) => void;
  onEditHeadline: (line: 1 | 2) => void;
}) {
  const { tab } = model.panel;

  if (tab === "picture") {
    const pics = model.rows.pictures.cards;
    const chosenPic = model.picture.chosen;
    const currentIdx = chosenPic
      ? pics.findIndex((c) => c.windowIndex === chosenPic.window.index)
      : -1;
    const active = currentIdx >= 0 ? pics[currentIdx] : pics[0];
    if (!active) {
      return <span className="te-ph-chip is-ink">ไม่มีภาพ</span>;
    }
    const idx = currentIdx >= 0 ? currentIdx : 0;
    const step = (delta: -1 | 1) => {
      const next = pics[idx + delta];
      if (!next) return;
      model.transport.pause();
      model.select({ row: "pictures", id: next.id });
      model.transport.seek(next.startMs + Math.min(300, Math.floor((next.endMs - next.startMs) / 3)));
    };
    return (
      <div className="te-ph-tool-ctx">
        <div className="te-ph-stepper">
          <button
            type="button"
            className="te-ph-ib"
            aria-label="ภาพก่อนหน้า"
            disabled={idx <= 0}
            onClick={() => step(-1)}
          >
            <PhoneIcon name="back" plate={idx > 0} />
          </button>
          <span className="te-ph-chip">ภาพ {active.number}</span>
          <button
            type="button"
            className="te-ph-ib"
            aria-label="ภาพถัดไป"
            disabled={idx >= pics.length - 1}
            onClick={() => step(1)}
          >
            <PhoneIcon name="back" flip plate={idx < pics.length - 1} />
          </button>
        </div>
        {chosenPic ? (
          <div className="te-ph-lenp">
            <button
              type="button"
              className="te-ph-cmd-btn te-ph-lenp-btn"
              aria-label={chosenPic.shorter.name}
              aria-disabled={!chosenPic.shorter.available}
              onClick={() => press(chosenPic.shorter, model.say)}
            >
              <PhoneIcon name="minus" plate={chosenPic.shorter.available} />
            </button>
            <span className="te-ph-lenp-val">ยาว {formatSecondsOneDecimal(active.endMs - active.startMs)} วิ</span>
            <button
              type="button"
              className="te-ph-cmd-btn te-ph-lenp-btn"
              aria-label={chosenPic.longer.name}
              aria-disabled={!chosenPic.longer.available}
              onClick={() => press(chosenPic.longer, model.say)}
            >
              <PhoneIcon name="plus" plate={chosenPic.longer.available} />
            </button>
          </div>
        ) : (
          <p className="te-ph-meta">ยาว {formatSecondsOneDecimal(active.endMs - active.startMs)} วิ</p>
        )}
      </div>
    );
  }

  if (tab === "subtitle") {
    const caps = model.rows.captions.cards;
    const selectedIdx =
      model.selection?.row === "captions"
        ? caps.findIndex((c) => c.id === model.selection!.id)
        : -1;
    const idx = selectedIdx >= 0 ? selectedIdx : 0;
    const active = caps[idx];
    if (!active) return null;
    const step = (delta: -1 | 1) => {
      const next = caps[idx + delta];
      if (!next) return;
      model.transport.pause();
      model.select({ row: "captions", id: next.id });
      model.transport.seek(next.startMs + Math.min(200, Math.floor((next.endMs - next.startMs) / 3)));
    };
    const { scope, colors, look, clearColor } = model.subtitle;
    const chosenOverride = model.words.overrides[active.index];
    const hasCardColorOverride = Boolean(clearColor) && scope.value === "one" && (
      Boolean(chosenOverride?.textColor || chosenOverride?.accentColor)
      || colors.textColor.toLowerCase() !== look.textColor.toLowerCase()
      || colors.accentColor.toLowerCase() !== look.accentColor.toLowerCase()
    );
    return (
      <div className="te-ph-tool-ctx">
        <div className="te-ph-stepper">
          <button
            type="button"
            className="te-ph-ib"
            aria-label="ซับก่อนหน้า"
            disabled={idx <= 0}
            onClick={() => step(-1)}
          >
            <PhoneIcon name="back" plate={idx > 0} />
          </button>
          <span className="te-ph-chip">ซับ {active.number}</span>
          <button
            type="button"
            className="te-ph-ib"
            aria-label="ซับถัดไป"
            disabled={idx >= caps.length - 1}
            onClick={() => step(1)}
          >
            <PhoneIcon name="back" flip plate={idx < caps.length - 1} />
          </button>
        </div>
        <button
          type="button"
          className="te-ph-word-btn"
          data-phone-opener="write-caption"
          aria-label={`แก้คำซับ ${active.number}`}
          onClick={() => {
            model.select({ row: "captions", id: active.id });
            onEditCaption(active.id);
          }}
        >
          <span data-te-dots>{active.text || "ซับว่าง"}</span>
          <PhoneIcon name="pen" className="te-ph-cap-pen" />
        </button>
        <div className="te-ph-scope" role="group" aria-label="ใช้กับ">
          <button
            type="button"
            className="te-ph-scope-btn"
            aria-pressed={scope.value === "all"}
            onClick={() => scope.set("all")}
          >
            {low ? "ทุกแผ่น" : "ใช้กับทุกแผ่น"}
          </button>
          <button
            type="button"
            className="te-ph-scope-btn"
            aria-pressed={scope.value === "one"}
            aria-disabled={!scope.one.available}
            onClick={() => {
              if (scope.one.available) scope.set("one");
              else model.say(scope.one.reason);
            }}
          >
            {low ? "แผ่นนี้" : `เฉพาะซับ ${active.number}`}
          </button>
          {hasCardColorOverride && (
            <button
              type="button"
              className="te-ph-cmd-btn"
              onClick={() => clearColor?.()}
            >
              คืนค่าเดิม
            </button>
          )}
        </div>
      </div>
    );
  }

  if (tab === "headline") {
    const h = model.headline.value;
    if (!h.enabled) {
      return (
        <div className="te-ph-tool-ctx">
          <span className="te-ph-chip is-ink">ไม่มีพาดหัว</span>
          <button type="button" className="te-ph-cmd-btn" data-phone-opener="write-headline-1" onClick={() => onEditHeadline(1)}>
            <PhoneIcon name="pen" />
            <span>เขียนพาดหัว</span>
          </button>
        </div>
      );
    }
    const { startMs, endMs } = model.rows.headline.cards[0] ?? { startMs: 0, endMs: Math.min(h.durationMs, model.transport.durationMs) };
    return (
      <div className="te-ph-tool-ctx">
        <span className="te-ph-chip">พาดหัว {formatMinutesSeconds(startMs)}–{formatMinutesSeconds(endMs)}</span>
        <button type="button" className="te-ph-word-btn" data-phone-opener="write-headline-1" onClick={() => onEditHeadline(1)}>
          <span data-te-dots>{h.headline || "บรรทัด 1"}</span>
          <PhoneIcon name="pen" className="te-ph-cap-pen" />
        </button>
        <button type="button" className="te-ph-word-btn" data-phone-opener="write-headline-2" onClick={() => onEditHeadline(2)}>
          <span data-te-dots>{h.subheadline || "บรรทัด 2"}</span>
          <PhoneIcon name="pen" className="te-ph-cap-pen" />
        </button>
        {!low && (
          <button
            type="button"
            className="te-ph-cmd-btn"
            aria-disabled={!model.transport.opening.available}
            onClick={() => press(model.transport.opening, model.say)}
          >
            <PhoneIcon name="play" plate={model.transport.opening.available} />
            <span>ดู 3 วิแรก</span>
          </button>
        )}
      </div>
    );
  }

  if (tab === "logo") {
    return (
      <div className="te-ph-tool-ctx">
        <span className={`te-ph-chip ${model.logo.value?.enabled ? "" : "is-ink"}`}>โลโก้</span>
        <p className="te-ph-meta">
          {model.logo.value?.enabled && model.logo.shown.on ? "กำลังแสดง" : "ยังไม่ได้ใส่"}
        </p>
      </div>
    );
  }

  if (tab === "music") {
    const card = model.rows.music.cards[0];
    return (
      <div className="te-ph-tool-ctx">
        <span className={`te-ph-chip ${model.music.isOn ? "" : "is-ink"}`}>เพลง</span>
        <p className="te-ph-meta" data-te-dots>
          {model.music.isOn ? card?.title ?? "เพลงของคลิปนี้" : "ยังไม่มีเพลง"}
        </p>
      </div>
    );
  }

  // style
  return (
    <div className="te-ph-tool-ctx">
      <span className="te-ph-chip is-ink">ทั้งคลิป</span>
    </div>
  );
}

export function exportButtonLabel(model: TimelineEditorModel): string {
  const { step } = model.exporting.state;
  if (step === "making") {
    const { percent } = model.exporting.state;
    return percent !== null ? `กำลังส่งออก ${percent}%` : "กำลังส่งออก";
  }
  if (step === "pictures") return "กำลังใส่ภาพใหม่";
  return "ส่งออกคลิป";
}

export function PhoneSideColumn({
  model,
  mode,
  writeKind,
  vp,
  showToolStrip,
  onOpenList,
  onOpenFull,
  onEditCaption,
  onEditHeadline,
}: {
  model: TimelineEditorModel;
  mode: PhoneMode;
  writeKind: PhoneWriteKind | null;
  vp: PhoneViewportState;
  showToolStrip: boolean;
  onOpenList: () => void;
  onOpenFull: () => void;
  onEditCaption: (cardId: string) => void;
  onEditHeadline: (line: 1 | 2) => void;
}) {
  const fullScreenIconBtn = (
    <button
      type="button"
      className="te-ph-ib te-ph-fs-icon"
      aria-label="ดูเต็มจอ"
      onClick={onOpenFull}
    >
      <PhoneIcon name="full" />
    </button>
  );

  // While writing a headline, the caption list steps aside (plan: "Small things the design left open").
  if (mode === "write") {
    if (writeKind === "headline" || vp.height < 360) {
      return <div className="te-ph-col is-quiet" />;
    }
    return (
      <div className="te-ph-col is-write">
        <MiniCaptionRows model={model} editing onEditCaption={onEditCaption} />
      </div>
    );
  }

  // Compact home (390x664, 360x640): play, strip, all captions, full-screen and export stand beside the clip.
  // When tight (e.g. notice strip or wrapped commands at 360x640), full-screen moves inline beside play+time so export never clips.
  if (mode === "home" && vp.compact) {
    return (
      <div className={["te-ph-col is-compact", vp.tightCompact ? "is-tight" : ""].filter(Boolean).join(" ")}>
        <PhoneTransportBar
          model={model}
          showStrip
          showMute
          trailing={vp.tightCompact ? fullScreenIconBtn : undefined}
          className="is-stacked"
        />
        <button type="button" className="te-ph-all-btn is-plain" onClick={onOpenList}>
          <PhoneIcon name="rows" />
          <b>ซับทั้งหมด</b>
          <span>{model.rows.captions.cards.length}</span>
        </button>
        {!vp.tightCompact && (
          <button type="button" className="te-ph-fs-btn" onClick={onOpenFull}>
            <PhoneIcon name="full" />
            <span>ดูเต็มจอ</span>
          </button>
        )}
        <GoButton className="te-ph-go is-compact" icon="down" onClick={model.exporting.open}>
          {exportButtonLabel(model)}
        </GoButton>
      </div>
    );
  }

  // Standard home or export sheet open: "ซับทั้งหมด", scrollable caption list, "ดูเต็มจอ".
  if (mode === "home" || mode === "export") {
    return (
      <div className="te-ph-col is-home">
        <button type="button" className="te-ph-all-btn" onClick={onOpenList}>
          <PhoneIcon name="rows" />
          <b>ซับทั้งหมด</b>
          <span>{model.rows.captions.cards.length}</span>
        </button>
        {!vp.compact && (
          <MiniCaptionRows model={model} editing={false} onEditCaption={onEditCaption} />
        )}
        <button type="button" className="te-ph-fs-btn" onClick={onOpenFull}>
          <PhoneIcon name="full" />
          <span>ดูเต็มจอ</span>
        </button>
      </div>
    );
  }

  // All rows mode or full caption list mode: play+time (+ full-screen icon on row 2 in rows so it never clips).
  if (mode === "rows" || mode === "list") {
    return (
      <div className={`te-ph-col is-${mode}`}>
        <PhoneTransportBar
          model={model}
          showStrip={false}
          showMute={false}
          trailing={mode === "list" ? fullScreenIconBtn : undefined}
          className="is-inline"
        />
        <PhoneCommandRow
          model={model}
          stacked
          compactHead={vp.low}
          hideIcons={vp.low}
          headTrailing={mode === "rows" ? fullScreenIconBtn : undefined}
          onWriteCaption={() => {
            const selectedId =
              model.selection?.row === "captions"
                ? model.selection.id
                : model.rows.captions.cards[0]?.id;
            if (selectedId) onEditCaption(selectedId);
          }}
          onWriteHeadline={() => onEditHeadline(1)}
        />
        {mode === "rows" && !vp.veryLow && (
          <GoButton className="te-ph-go is-compact" icon="down" onClick={model.exporting.open}>
            {exportButtonLabel(model)}
          </GoButton>
        )}
      </div>
    );
  }

  // Open tool mode: play+time+full (+ segmented strip when room allows) + contextual stepper.
  if (mode === "tool") {
    return (
      <div className="te-ph-col is-tool">
        <PhoneTransportBar
          model={model}
          showStrip={showToolStrip}
          showMute={false}
          trailing={vp.roomyTool ? undefined : fullScreenIconBtn}
          className="is-inline"
        />
        <ToolSideContext
          model={model}
          low={vp.low}
          onEditCaption={onEditCaption}
          onEditHeadline={onEditHeadline}
        />
        {vp.roomyTool && (
          <button type="button" className="te-ph-fs-btn" onClick={onOpenFull}>
            <PhoneIcon name="full" />
            <span>ดูเต็มจอ</span>
          </button>
        )}
      </div>
    );
  }

  return null;
}
