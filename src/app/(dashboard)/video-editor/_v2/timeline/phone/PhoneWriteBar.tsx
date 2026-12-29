"use client";

/**
 * Keyboard-docked writing bar (`mode === "write"`).
 * - Caption: bound to a stable `CaptionCard` (by card id, looked up each render).
 * - Headline: line 1 uses `AutoGrowTextarea` (grows up to 4 rows with scrollHeight fallback,
 *   preserving existing `\n`); sends `enabled: true` only when non-blank.
 * - Name: commits once on "เสร็จ", Enter, blur, or unmount (never blank). Editing again after blur
 *   marks the draft dirty again; Esc reverts to the last saved name.
 * - Reports its measured height via `onHeightChange` so the clip frame yields room cleanly.
 * - IME composition (`isComposing`) on Enter never closes the bar.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { AutoGrowTextarea } from "../panels/panel-shared";
import type { CaptionCard, TimelineEditorModel } from "../types";
import type { PhoneWriteKind } from "./use-phone-viewport";

export function PhoneWriteBar({
  model,
  kind,
  captionCard,
  headlineFocusLine,
  onHeightChange,
  onDone,
}: {
  model: TimelineEditorModel;
  kind: PhoneWriteKind;
  captionCard: CaptionCard | null;
  headlineFocusLine: 1 | 2;
  onHeightChange?: (height: number) => void;
  onDone: () => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const headlineLine1Ref = useRef<HTMLTextAreaElement>(null);
  const headlineLine2Ref = useRef<HTMLInputElement>(null);

  const [nameDraft, setNameDraft] = useState(model.name);
  const initialNameRef = useRef(model.name);
  const nameDraftRef = useRef(model.name);
  const nameSettledRef = useRef(false);
  const setNameRef = useRef(model.setName);
  useEffect(() => {
    setNameRef.current = model.setName;
  }, [model.setName]);

  // Measure the real bar height (including wrapped multi-row headline textarea) so the clip stays clear.
  useEffect(() => {
    const node = barRef.current;
    if (!node || !onHeightChange) return;
    const report = () => onHeightChange(Math.ceil(node.getBoundingClientRect().height));
    report();
    const observer = new ResizeObserver(report);
    observer.observe(node);
    return () => observer.disconnect();
  }, [onHeightChange]);

  const commitNameOnce = useCallback(() => {
    if (kind !== "name" || nameSettledRef.current) return;
    nameSettledRef.current = true;
    const trimmed = nameDraftRef.current.trim();
    if (trimmed && trimmed !== initialNameRef.current) {
      initialNameRef.current = trimmed;
      setNameRef.current(trimmed);
    }
  }, [kind]);

  // Commit pending name edit on unmount unless already settled or cancelled by Esc.
  useEffect(() => () => { commitNameOnce(); }, [commitNameOnce]);

  useEffect(() => {
    const target =
      kind === "headline"
        ? headlineFocusLine === 2
          ? headlineLine2Ref.current
          : headlineLine1Ref.current
        : inputRef.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    const end = target.value.length;
    try {
      target.setSelectionRange(end, end);
    } catch {
      /* Ignore selection errors on unsupported input states. */
    }
  }, [kind, captionCard?.id, headlineFocusLine]);

  const finish = () => {
    commitNameOnce();
    onDone();
  };

  const cancel = () => {
    if (kind === "name") nameSettledRef.current = true;
    onDone();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      finish();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };

  if (kind === "headline") {
    const h = model.headline.value;
    return (
      <div ref={barRef} className="te-ph-write" role="region" aria-label="แก้พาดหัว">
        <div className="te-ph-write-fields">
          <label className="te-ph-field is-multiline">
            <span>บรรทัด 1</span>
            <AutoGrowTextarea
              ref={headlineLine1Ref}
              aria-label="บรรทัดแรก"
              placeholder="บรรทัดแรก"
              value={h.headline}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
              onChange={(event) => {
                const next = event.target.value;
                model.headline.set(next.trim() ? { headline: next, enabled: true } : { headline: next });
              }}
              onKeyDown={onKeyDown}
            />
          </label>
          <label className="te-ph-field">
            <span>บรรทัด 2</span>
            <input
              ref={headlineLine2Ref}
              type="text"
              aria-label="บรรทัดเน้น"
              placeholder="บรรทัดเน้น"
              value={h.subheadline ?? ""}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
              onChange={(event) => model.headline.set({ subheadline: event.target.value })}
              onKeyDown={onKeyDown}
            />
          </label>
        </div>
        <button type="button" className="te-ph-done" onClick={finish}>
          เสร็จ
        </button>
      </div>
    );
  }

  if (kind === "name") {
    return (
      <div ref={barRef} className="te-ph-write" role="region" aria-label="แก้ชื่อคลิป">
        <div className="te-ph-write-fields">
          <label className="te-ph-field">
            <span>ชื่อคลิป</span>
            <input
              ref={inputRef}
              type="text"
              aria-label="ชื่อคลิป"
              maxLength={80}
              value={nameDraft}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
              onChange={(event) => {
                const next = event.target.value;
                nameDraftRef.current = next;
                nameSettledRef.current = false;
                setNameDraft(next);
              }}
              onBlur={commitNameOnce}
              onKeyDown={onKeyDown}
            />
          </label>
        </div>
        <button
          type="button"
          className="te-ph-done"
          onMouseDown={(event) => event.preventDefault()}
          onClick={finish}
        >
          เสร็จ
        </button>
      </div>
    );
  }

  if (!captionCard) return null;

  return (
    <div ref={barRef} className="te-ph-write" role="region" aria-label="แก้ข้อความซับ">
      <div className="te-ph-write-fields">
        <label className="te-ph-field">
          <span>ซับ {captionCard.number}</span>
          <input
            ref={inputRef}
            type="text"
            aria-label="ข้อความซับ"
            value={captionCard.text}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="done"
            onChange={(event) => model.words.setText(captionCard.index, event.target.value)}
            onKeyDown={onKeyDown}
          />
        </label>
      </div>
      <button type="button" className="te-ph-done" onClick={finish}>
        เสร็จ
      </button>
    </div>
  );
}
